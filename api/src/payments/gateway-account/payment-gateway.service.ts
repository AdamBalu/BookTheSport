import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, PaymentProvider } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { BROWSER_API_PREFIX } from '../../files/config'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CreditTopUpsService, TestDrawsSpent } from '../../sales/credit/credit-top-ups.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ConfigScope } from '../../tenancy/config-scope'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { webOriginOf } from '../../utils/web-origin.utils'
import { COMGATE_NOTIFY_PATH } from '../config'
import { GatewayCredentials, gatewayOf, PAYMENT_GATEWAYS, PaymentGateways } from '../gateway/payment-gateway.port'
import { TestHoldingVoids } from '../products/test-holding-voids.service'
import { GatewayCredentialsService } from './gateway-credentials.service'
import { GatewaySecretCipher } from './gateway-secret.cipher'
import {
  PatchPaymentGatewayModeDto,
  PaymentGatewayDto,
  PaymentGatewayModePreviewDto,
  PaymentGatewayTestDto,
  PutPaymentGatewayDto,
} from './payment-gateway.dto'
import { GatewayAccountFields, PaymentGatewayMapper } from './payment-gateway.mapper'

/** The one provider a centre can connect in v1 (payments design §1). */
const PROVIDER = PaymentProvider.comgate

const ACCOUNT_SELECT = {
  id: true,
  provider: true,
  merchantId: true,
  testMode: true,
  wentLiveAt: true,
  createdAt: true,
} as const

/**
 * The switch and its preview walk every test payment of a centre in one transaction, so they get what no other step does.
 * The default's 10 s is the per-request budget (ADR-0010); measured on the seed in the plan's running notes.
 */
const SWITCH_TX = { timeout: 60_000 }

/** What one walk of `voidTestMoney` took back: the audit entry's sums, and the preview's figures. */
interface TestMoneyTaken {
  testCreditVoidedMinor: number
  testCreditVoidedCount: number
  testPaymentsVoidedMinor: number
  testPaymentsVoidedCount: number
  testHoldingsVoidedMinor: number
  testHoldingsVoidedCount: number
  testFutureBookingCount: number
  testDebtCount: number
}

/** Carries the preview's answer out of the transaction it rolls back. */
class PreviewRolledBack extends Error {
  constructor(readonly taken: TestMoneyTaken | null) {
    super('A preview of the switch changes nothing.')
  }
}

const noAccount = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The centre has no payment gateway connected.')

/** ADM-4 (payments design §2.10): the centre's merchant account, write-only for its secret. */
@Injectable()
export class PaymentGatewayService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly scope: ConfigScope,
    private readonly centres: CentreContextStore,
    private readonly config: AppConfigService,
    private readonly company: CompanyService,
    private readonly cipher: GatewaySecretCipher,
    private readonly credentials: GatewayCredentialsService,
    private readonly audit: AuditService,
    private readonly mapper: PaymentGatewayMapper,
    private readonly logger: CustomLogger,
    private readonly actors: ActorContextStore,
    private readonly topUps: CreditTopUpsService,
    private readonly refunds: RefundsService,
    private readonly holdings: TestHoldingVoids,
    private readonly bookingSettlement: BookingSettlementService,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  async get(): Promise<PaymentGatewayDto> {
    return this.toDto(await this.findActive())
  }

  /** `@ManualTenantTransaction()`: the gateway is asked with no transaction open; a refusal leaves the old row as it is. */
  async put(dto: PutPaymentGatewayDto): Promise<PaymentGatewayDto> {
    const centreId = this.scope.centreId()
    if (!(await this.tenantDb.run(centreId, (tx) => this.company.isComplete(tx)))) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
    }
    const { ok } = await this.verify({ merchantId: dto.merchantId, secret: dto.secret, testMode: true })
    if (!ok) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.GATEWAY_CREDENTIALS_REJECTED,
        'The payment gateway refused these credentials.',
      )
    }
    return this.tenantDb.run(centreId, () => this.replaceAccount(dto))
  }

  /**
   * `@ManualTenantTransaction()`: its own, longer transaction. Going live is one-way: real customers and real money stand
   * on it from then on, so the way back answers 409 and only a repeat of live is still an answer.
   */
  async patchMode(dto: PatchPaymentGatewayModeDto): Promise<PaymentGatewayDto> {
    if (!dto.testMode && !this.config.payments.liveAllowed) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.LIVE_PAYMENTS_DISABLED,
        'Live payments are not allowed yet.',
      )
    }
    return this.tenantDb.run(
      this.scope.centreId(),
      async () => {
        await this.scope.lock()
        const current = await this.findActive()
        if (!current) throw noAccount()
        if (dto.testMode && !current.testMode) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCodeEnum.GATEWAY_WENT_LIVE,
            'This centre has gone live, and a centre that has cannot go back to test.',
          )
        }
        if (current.testMode === dto.testMode) return this.toDto(current)
        const now = new Date()
        const saved = await this.goLive(current.id, now)
        const voided = await this.voidTestMoney(now)
        await this.audit.record(this.txHost.tx, {
          entityType: 'PaymentGatewayAccount',
          entityId: saved.id,
          oldValues: this.mapper.auditedFields(current),
          newValues: { ...this.mapper.auditedFields(saved), ...voided },
        })
        return this.toDto(saved)
      },
      SWITCH_TX,
    )
  }

  /**
   * What the switch to live would take back, for its dialog: the switch itself, in a transaction that rolls back, so the
   * two can't disagree and credit's walk needs no second telling. It takes the switch's locks for that moment. A centre
   * already live has nothing to take back.
   */
  async previewLive(): Promise<PaymentGatewayModePreviewDto> {
    let taken: TestMoneyTaken | null
    try {
      await this.tenantDb.run(
        this.scope.centreId(),
        async () => {
          await this.scope.lock()
          const current = await this.findActive()
          if (!current) throw noAccount()
          if (!current.testMode) throw new PreviewRolledBack(null)
          const now = new Date()
          await this.goLive(current.id, now)
          const taken = await this.voidTestMoney(now)
          // The deferred guards would otherwise never fire on a rollback: a preview fails where the commit would.
          await this.txHost.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`
          throw new PreviewRolledBack(taken)
        },
        SWITCH_TX,
      )
      throw new Error('A preview always rolls back.')
    } catch (err: unknown) {
      if (!(err instanceof PreviewRolledBack)) throw err
      ;({ taken } = err)
    }
    return {
      futureBookingCount: taken?.testFutureBookingCount ?? 0,
      debtCount: taken?.testDebtCount ?? 0,
      creditMinor: taken?.testCreditVoidedMinor ?? 0,
      holdingCount: taken?.testHoldingsVoidedCount ?? 0,
    }
  }

  private goLive(id: string, now: Date) {
    return this.txHost.tx.paymentGatewayAccount.update({
      where: { id },
      data: { testMode: false, wentLiveAt: now, updatedBy: this.scope.updatedBy() },
      select: ACCOUNT_SELECT,
    })
  }

  /**
   * Same transaction as the switch (credit design §2.9), after the row: a test payment landing now then voids itself. What
   * paid for a court or a debt first, then the holdings test money bought, so the credit a court drew is back on the balance
   * for the voids that follow. The status change, by this admin, and the sums in this entry are what staff read: the
   * bookings stay on the calendar, unpaid. Runs for the switch and for its preview, which rolls back.
   */
  private async voidTestMoney(now: Date): Promise<TestMoneyTaken> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A configuration route needs a staff actor (Access.staff).')
    const tx = this.txHost.tx
    const actor = { kind: ActorKind.staff, staffId: staff.staffMemberId }
    const spent: TestDrawsSpent = new Map()
    const payments = await this.refunds.voidTestPayments(tx, actor, now, spent)
    const holdings = await this.holdings.voidAll(tx, { actor, updatedBy: staff.userAccountId, now }, spent)
    await this.bookingSettlement.syncPaid(
      tx,
      [...payments.bookingIds, ...holdings.bookingIds],
      { kind: ActorKind.staff, accountId: staff.userAccountId },
      now,
    )
    const credit = await this.topUps.voidTestMoney(tx, actor, now, spent)
    return {
      testCreditVoidedMinor: credit.voidedMinor,
      testCreditVoidedCount: credit.voidedCount,
      testPaymentsVoidedMinor: payments.voidedMinor,
      testPaymentsVoidedCount: payments.voidedCount,
      testHoldingsVoidedMinor: holdings.voidedMinor,
      testHoldingsVoidedCount: holdings.holdingCount,
      testFutureBookingCount: new Set([...payments.courtBookingIds, ...holdings.bookingIds]).size,
      testDebtCount: payments.debtCount + holdings.debtCount,
    }
  }

  /** Archives: not offered from then on, while in-flight payments and refunds keep reading the row. */
  async delete(): Promise<void> {
    await this.scope.lock()
    const current = await this.findActive()
    if (!current) throw noAccount()
    await this.txHost.tx.paymentGatewayAccount.update({
      where: { id: current.id },
      data: { archivedAt: new Date(), updatedBy: this.scope.updatedBy() },
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'PaymentGatewayAccount',
      entityId: current.id,
      oldValues: this.mapper.auditedFields(current),
      newValues: null,
    })
  }

  /** `@ManualTenantTransaction()`: asks the gateway about the stored credentials and changes nothing. */
  async test(): Promise<PaymentGatewayTestDto> {
    const active = await this.tenantDb.run(this.scope.centreId(), (tx) => this.credentials.active(tx, PROVIDER))
    if (!active) throw noAccount()
    const { ok, methods } = await this.verify(active)
    return { ok, methods: [...methods] }
  }

  private async replaceAccount(dto: PutPaymentGatewayDto): Promise<PaymentGatewayDto> {
    await this.scope.lock()
    const centreId = this.scope.centreId()
    const updatedBy = this.scope.updatedBy()
    const current = await this.findActive()
    if (current) {
      await this.txHost.tx.paymentGatewayAccount.update({
        where: { id: current.id },
        data: { archivedAt: new Date(), updatedBy },
      })
    }
    // Going live is one-way, whatever merchant comes next, and after a disconnect too (the plan's running notes, XC-23).
    const { wentLiveAt } = (await this.txHost.tx.paymentGatewayAccount.findFirst({
      where: { centreId, wentLiveAt: { not: null } },
      select: { wentLiveAt: true },
    })) ?? { wentLiveAt: null }
    const merchantId = dto.merchantId
    const { ciphertext, keyRef } = this.cipher.encrypt({ centreId, provider: PROVIDER, merchantId }, dto.secret)
    const saved = await this.txHost.tx.paymentGatewayAccount.create({
      data: {
        centreId,
        provider: PROVIDER,
        merchantId,
        secretCiphertext: ciphertext,
        keyRef,
        testMode: wentLiveAt === null,
        wentLiveAt,
        updatedBy,
      },
      select: ACCOUNT_SELECT,
    })
    await this.audit.record(this.txHost.tx, {
      entityType: 'PaymentGatewayAccount',
      entityId: saved.id,
      oldValues: current && this.mapper.auditedFields(current),
      newValues: this.mapper.auditedFields(saved),
    })
    return this.toDto(saved)
  }

  /** `ok: false` is the gateway's refusal. Not being able to ask says nothing about the credentials (§2.8): 502. */
  private async verify(credentials: GatewayCredentials): Promise<{ ok: boolean; methods: readonly string[] }> {
    try {
      return await gatewayOf(this.gateways, PROVIDER).verify(credentials)
    } catch (err: unknown) {
      this.logger.warn({
        message: err instanceof Error ? err.message : String(err),
        code: 'GATEWAY_VERIFY_FAILED',
      })
      throw new AppException(
        HttpStatus.BAD_GATEWAY,
        ErrorCodeEnum.GATEWAY_UNAVAILABLE,
        'The payment gateway is not answering.',
      )
    }
  }

  private findActive() {
    return this.txHost.tx.paymentGatewayAccount.findFirst({
      where: { centreId: this.scope.centreId(), provider: PROVIDER, archivedAt: null },
      select: ACCOUNT_SELECT,
    })
  }

  private toDto(account: GatewayAccountFields | null): PaymentGatewayDto {
    const centre = this.centres.get()
    if (!centre) throw new Error('A configuration route needs a resolved centre (CentreScope required).')
    const origin = webOriginOf(this.config.publicWeb, centre.webHost)
    return this.mapper.mapGatewayToDto(account, {
      notifyUrl: `${origin}${BROWSER_API_PREFIX}/${COMGATE_NOTIFY_PATH}`,
      serverIps: this.config.payments.egressIps,
      liveAllowed: this.config.payments.liveAllowed,
    })
  }
}
