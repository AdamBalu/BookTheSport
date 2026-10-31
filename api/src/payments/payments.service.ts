import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, PaymentProvider, PaymentStatus, PersonRelation, Prisma, Tender } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { BookingPaymentService, PaymentChannelEnum, PayOrderDto } from '../booking/bookings/booking-payment.service'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { PaginatedQuery } from '../common/dto/paginator.dto'
import { AppException } from '../common/exceptions/app.exception'
import { AppConfigService } from '../config/app-config.service'
import { ownProfileId } from '../customer/own-profile'
import { CustomLogger } from '../logging/logger.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { BillingService } from '../sales/billing/billing.service'
import { TenantTx } from '../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { webOriginOf } from '../utils/web-origin.utils'
import { PAYMENT_RETURN_PATH } from './config'
import { BillingDocumentDto, InvoiceRequestDto } from './desk/desk-payments.dto'
import { DeskPaymentsMapper } from './desk/desk-payments.mapper'
import {
  GatewayCredentials,
  gatewayOf,
  PAYMENT_GATEWAYS,
  PaymentChannel,
  PaymentGateways,
} from './gateway/payment-gateway.port'
import { GatewayCredentialsService } from './gateway-account/gateway-credentials.service'
import { MY_PAYMENT_SELECT, PaymentMapper } from './payment.mapper'
import { PaymentConfirmer } from './payment-confirmer'
import { MyPaymentDto, PaymentStartDto } from './payments.dto'

/** The one provider a centre can connect in v1 (payments design §1). */
const PROVIDER = PaymentProvider.comgate
/** The gateway's shortest expiry; the hold outlasts it (§2.5). */
const GATEWAY_EXPIRY_MINUTES = 30
/** The return page asks the gateway at most this often per payment; otherwise it reads the stored state (§5.3). */
const REFRESH_EVERY_MS = 5_000
/** What a return page can still learn about: `cancelled` too, since late money wins over it (§5.3). */
const STILL_OPEN: PaymentStatus[] = [PaymentStatus.created, PaymentStatus.pending, PaymentStatus.cancelled]
/** "Moje platby" lists money that came in or is on its way; an attempt that took none has no row (G-P6). */
const LISTED: PaymentStatus[] = [PaymentStatus.created, PaymentStatus.pending, PaymentStatus.paid]

const CHANNELS: Record<PaymentChannelEnum, PaymentChannel> = {
  [PaymentChannelEnum.ALL]: 'all',
  [PaymentChannelEnum.APPLE_PAY]: 'apple_pay',
  [PaymentChannelEnum.GOOGLE_PAY]: 'google_pay',
}

const PAYER_SELECT = {
  emailNormalized: true,
  phoneE164: true,
  language: true,
  people: {
    where: { relation: PersonRelation.self },
    select: { firstName: true, lastName: true },
    take: 1,
  },
} satisfies Prisma.CustomerProfileSelect

/** Steps 2–3 of a start, with what §5.4 sends: read at this moment, stored nowhere of ours. */
type GatewayRequest = Parameters<ReturnType<typeof gatewayOf>['create']>[1]

interface GatewayStart {
  paymentId: string
  credentials: GatewayCredentials
  request: GatewayRequest
  holdExpiresAt: Date | null
}

const paymentNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The payment was not found.')
const gatewayUnavailable = () =>
  new AppException(
    HttpStatus.BAD_GATEWAY,
    ErrorCodeEnum.GATEWAY_UNAVAILABLE,
    'The payment gateway is not answering. Try again, or choose another way to pay.',
  )

/**
 * Online payments on the customer's side (payments design §2.5, §5.4). The routes that reach the gateway run with no
 * request transaction, so no connection is held during the call. The own-only reads answer 404 for anyone else's (XC-3).
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly config: AppConfigService,
    private readonly bookingPayments: BookingPaymentService,
    private readonly credentials: GatewayCredentialsService,
    private readonly confirmer: PaymentConfirmer,
    private readonly billing: BillingService,
    private readonly mapper: PaymentMapper,
    private readonly deskMapper: DeskPaymentsMapper,
    private readonly logger: CustomLogger,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  /** `POST /bookings/orders/:orderId/pay`: prepare, then the gateway outside any transaction, then record (§2.5). */
  async startForHeldOrder(orderId: string, body: PayOrderDto): Promise<PaymentStartDto> {
    const centre = this.centre()
    const now = new Date()
    const start = await this.tenantDb.run(centre.id, async (tx) => {
      const prepared = await this.bookingPayments.prepare(orderId, body, { creditDrawMinor: 0 }, now)
      const active = await this.credentials.active(tx, PROVIDER)
      if (!active)
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
          'This payment method is not available for this booking.',
        )
      const payment = await tx.payment.create({
        data: {
          centreId: centre.id,
          customerProfileId: prepared.profileId,
          gatewayAccountId: active.accountId,
          heldOrderId: orderId,
          tender: Tender.gateway,
          provider: PROVIDER,
          channel: body.channel,
          status: PaymentStatus.created,
          amountMinor: prepared.amountMinor,
          currency: centre.currency,
          testMode: active.testMode,
          checkoutSnapshot: prepared.snapshot as unknown as Prisma.InputJsonValue,
          updatedBy: prepared.accountId,
        },
        select: { id: true },
      })
      await tx.paymentPart.createMany({
        data: prepared.parts.map((part) => ({ ...part, centreId: centre.id, paymentId: payment.id })),
      })
      return {
        paymentId: payment.id,
        credentials: active,
        holdExpiresAt: prepared.holdExpiresAt,
        request: await this.gatewayRequest(tx, centre, {
          paymentId: payment.id,
          profileId: prepared.profileId,
          amountMinor: prepared.amountMinor,
          label: `Rez. ${orderId.slice(0, 8)}`,
          channel: CHANNELS[body.channel],
        }),
      }
    })
    return this.startAtGateway(centre.id, start)
  }

  /** `GET /me/payments`: the page and its total in one transaction. */
  @Transactional()
  async getAll(query: PaginatedQuery): Promise<{ data: MyPaymentDto[]; total: number }> {
    const tx = this.txHost.tx
    const where = { customerProfileId: { in: await this.ownProfileIds(tx) }, status: { in: LISTED } }
    const rows = await tx.payment.findMany({
      where,
      select: MY_PAYMENT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    return { data: this.mapper.mapArrayMyPaymentToDto(rows), total: await tx.payment.count({ where }) }
  }

  async get(paymentId: string): Promise<MyPaymentDto> {
    return this.ownPayment(this.txHost.tx, paymentId)
  }

  /**
   * `POST /me/payments/:id/refresh`, from the return page. A gateway that does not answer leaves the stored state: the
   * page keeps asking, and reconcile settles it anyway. A guarded touch of the row keeps it to once per 5 s across instances.
   */
  async refresh(paymentId: string): Promise<MyPaymentDto> {
    const centreId = this.centre().id
    const asked = await this.tenantDb.run(centreId, async (tx) => {
      await this.ownPayment(tx, paymentId)
      const now = new Date()
      const { count } = await tx.payment.updateMany({
        where: {
          id: paymentId,
          status: { in: STILL_OPEN },
          providerTransactionId: { not: null },
          updatedAt: { lte: new Date(now.getTime() - REFRESH_EVERY_MS) },
        },
        data: { updatedAt: now },
      })
      return count > 0
    })
    if (asked)
      await this.confirmer.sync(centreId, paymentId, 'return').catch((err: unknown) => {
        this.logger.warn({
          message: 'The gateway did not answer a refresh.',
          code: 'PAYMENT_REFRESH_FAILED',
          paymentId,
          reason: err instanceof Error ? err.message : String(err),
        })
      })
    return this.tenantDb.run(centreId, (tx) => this.ownPayment(tx, paymentId))
  }

  /** `POST /me/payments/:id/cancel`. A payment past cancelling is asked about instead: it may have been paid (§5.4). */
  async cancel(paymentId: string): Promise<MyPaymentDto> {
    const centreId = this.centre().id
    const found = await this.tenantDb.run(centreId, async (tx) => {
      await this.ownPayment(tx, paymentId)
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: { status: true, provider: true, providerTransactionId: true, gatewayAccountId: true, testMode: true },
      })
      const live = payment.status === PaymentStatus.created || payment.status === PaymentStatus.pending
      if (!live || !payment.provider || !payment.gatewayAccountId || !payment.providerTransactionId)
        return { live, reachable: null }
      const credentials = await this.credentials.forAccount(tx, payment.gatewayAccountId)
      return {
        live,
        reachable: {
          provider: payment.provider,
          transactionId: payment.providerTransactionId,
          credentials: { ...credentials, testMode: payment.testMode },
        },
      }
    })
    if (found.live)
      try {
        const answer =
          found.reachable === null
            ? 'cancelled'
            : await gatewayOf(this.gateways, found.reachable.provider).cancel(
                found.reachable.credentials,
                found.reachable.transactionId,
              )
        if (answer === 'cancelled') await this.confirmer.cancelled(centreId, paymentId)
        else await this.confirmer.sync(centreId, paymentId, 'return')
      } catch (err: unknown) {
        if (err instanceof AppException) throw err
        this.logger.warn({
          message: 'The gateway did not answer a cancel.',
          code: 'PAYMENT_CANCEL_FAILED',
          paymentId,
          reason: err instanceof Error ? err.message : String(err),
        })
        throw gatewayUnavailable()
      }
    return this.tenantDb.run(centreId, (tx) => this.ownPayment(tx, paymentId))
  }

  /** `POST /me/payments/:id/invoice`: one per payment; a customer's has no audit entry (§6). */
  async issueInvoice(paymentId: string, body: InvoiceRequestDto): Promise<BillingDocumentDto> {
    const tx = this.txHost.tx
    await this.ownPayment(tx, paymentId)
    const document = await this.billing.issueInvoice(
      tx,
      { id: paymentId },
      { companyName: body.companyName, ico: body.ico, dic: body.dic ?? null, addressLines: body.addressLines },
      { kind: ActorKind.customer },
    )
    return this.deskMapper.mapDocumentToDto(document)
  }

  /** The gateway outside any transaction. Its failure ends the attempt, not the hold (§2.5). */
  private async startAtGateway(centreId: string, start: GatewayStart): Promise<PaymentStartDto> {
    const { paymentId } = start
    let created: { transactionId: string; redirectUrl: string }
    try {
      created = await gatewayOf(this.gateways, PROVIDER).create(start.credentials, start.request)
    } catch (err: unknown) {
      this.logger.warn({
        message: 'The gateway did not create a payment.',
        code: 'PAYMENT_CREATE_FAILED',
        paymentId,
        reason: err instanceof Error ? err.message : String(err),
      })
      await this.tenantDb.run(centreId, (tx) =>
        tx.payment.updateMany({
          where: { id: paymentId, status: PaymentStatus.created },
          data: { status: PaymentStatus.failed },
        }),
      )
      throw gatewayUnavailable()
    }
    await this.tenantDb.run(centreId, (tx) =>
      tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.created },
        data: {
          status: PaymentStatus.pending,
          providerTransactionId: created.transactionId,
          redirectUrl: created.redirectUrl,
        },
      }),
    )
    return { paymentId, redirectUrl: created.redirectUrl, holdExpiresAt: start.holdExpiresAt }
  }

  /** The payer as the gateway requires them (§5.4): names and contacts go there and appear in no column or log of ours. */
  private async gatewayRequest(
    tx: TenantTx,
    centre: ResolvedCentre,
    payment: { paymentId: string; profileId: string; amountMinor: number; label: string; channel: PaymentChannel },
  ): Promise<GatewayRequest> {
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: payment.profileId },
      select: PAYER_SELECT,
    })
    const company = await tx.centreCompany.findFirstOrThrow({ select: { country: true } })
    const [self] = profile.people
    return {
      amountMinor: payment.amountMinor,
      currency: centre.currency,
      reference: payment.paymentId,
      label: payment.label,
      payerName: self ? `${self.firstName} ${self.lastName}` : '',
      payerEmail: profile.emailNormalized,
      payerPhone: profile.phoneE164,
      language: profile.language,
      country: company.country,
      channel: payment.channel,
      expiresInMinutes: GATEWAY_EXPIRY_MINUTES,
      returnUrl: `${webOriginOf(this.config.publicWeb, centre.webHost)}/${PAYMENT_RETURN_PATH}/${payment.paymentId}`,
    }
  }

  private async ownPayment(tx: TenantTx, paymentId: string): Promise<MyPaymentDto> {
    const row = await tx.payment.findFirst({
      where: { id: paymentId, customerProfileId: { in: await this.ownProfileIds(tx) } },
      select: MY_PAYMENT_SELECT,
    })
    if (!row) throw paymentNotFound()
    return this.mapper.mapMyPaymentToDto(row)
  }

  /** The caller's profile and the duplicates merged into it (§6); none answers as nothing of theirs. */
  private async ownProfileIds(tx: TenantTx): Promise<string[]> {
    const profileId = await ownProfileId(tx, { subject: this.actors.get().subject, centreId: this.centre().id })
    if (profileId === null) return []
    const merged = await tx.customerProfile.findMany({ where: { mergedIntoId: profileId }, select: { id: true } })
    return [profileId, ...merged.map(({ id }) => id)]
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A payment route ran without a resolved centre.')
    return centre
  }
}
