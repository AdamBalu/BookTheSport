import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BookingDepositService } from '../../booking/bookings/booking-deposit.service'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { ownProfileId } from '../../customer/own-profile'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CreditRules, CreditService } from '../../sales/credit/credit.service'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CreditEntryDto, CustomerCreditDto, RestoreExpiredReqDto, WalletDto } from './credit.dto'
import { CreditMapper } from './credit.mapper'

const pageOf = (query: PaginatedQuery) => ({ take: query.pageSize, skip: query.pageNumber * query.pageSize })

/**
 * The customer's wallet and the same account at the desk (CRD-3, CRD-6, credit design §2.2, §2.10, §4): reads only, in
 * the request's transaction. No route takes a centre id: the centre is the request's and RLS holds the rest, so one
 * person at two centres reads two balances. Names come from the booking and never from a staff member.
 */
@Injectable()
export class WalletService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly credit: CreditService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly deposits: BookingDepositService,
    private readonly company: CompanyService,
    private readonly mapper: CreditMapper,
    private readonly audit: AuditService,
  ) {}

  /** `GET /me/wallet`. */
  async getWallet(): Promise<WalletDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const centre = this.centre()
    const profileId = await this.ownProfile()
    const rules = await this.credit.rules(tx)
    const balanceMinor = await this.credit.balance(tx, profileId)
    return this.mapper.mapWalletToDto(await this.rulesFor(profileId, rules), {
      balanceMinor,
      availableMinor: await this.credit.available(tx, profileId, now),
      currency: centre.currency,
      expiresOn: await this.credit.expiryDate(tx, profileId, { balanceMinor, rules, timezone: centre.timezone }),
      depositMinor: await this.deposits.requiredOf(tx, profileId, now),
      debtMinor: await this.settlement.owedPastDue(tx, profileId, now),
      online: await this.canPayOnline(profileId),
    })
  }

  /** `GET /me/wallet/entries`: the page and its total in one transaction. */
  @Transactional()
  async getEntries(query: PaginatedQuery): Promise<{ data: CreditEntryDto[]; total: number }> {
    return this.entriesOf(await this.ownProfile(), query)
  }

  /** `GET /customers/:customerId/credit`. */
  async getCustomerCredit(customerId: string): Promise<CustomerCreditDto> {
    const tx = this.txHost.tx
    const centre = this.centre()
    await this.assertStaffCanRead(customerId)
    const rules = await this.credit.rules(tx)
    const balanceMinor = await this.credit.balance(tx, customerId)
    return this.mapper.mapCustomerCreditToDto(rules, {
      balanceMinor,
      availableMinor: await this.credit.available(tx, customerId, new Date()),
      currency: centre.currency,
      expiresOn: await this.credit.expiryDate(tx, customerId, { balanceMinor, rules, timezone: centre.timezone }),
      lastTopUp: await this.credit.lastTopUp(tx, customerId),
      restorableMinor: await this.credit.restorable(tx, customerId),
    })
  }

  /** `GET /customers/:customerId/credit/entries`. */
  @Transactional()
  async getCustomerEntries(
    customerId: string,
    query: PaginatedQuery,
  ): Promise<{ data: CreditEntryDto[]; total: number }> {
    await this.assertStaffCanRead(customerId)
    return this.entriesOf(customerId, query)
  }

  /** `POST /customers/:customerId/credit/restore-expired` (credit design §2.8): the amount alone goes to the audit log. */
  @Transactional()
  async restoreExpired(customerId: string, { expectedMinor }: RestoreExpiredReqDto): Promise<CustomerCreditDto> {
    const tx = this.txHost.tx
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A restore of expired credit needs a staff actor (Access.staff).')
    await this.assertStaffCanRead(customerId)
    const { anonymisedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: { anonymisedAt: true },
    })
    if (anonymisedAt !== null)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CREDIT_UNAVAILABLE, 'This customer was anonymised.')
    const { transactionId, amountMinor } = await this.credit.restoreExpired(tx, customerId, {
      expectedMinor,
      staffId: staff.staffMemberId,
      now: new Date(),
    })
    await this.audit.record(tx, {
      entityType: 'CreditExpiryRestore',
      entityId: transactionId,
      oldValues: null,
      newValues: { amountMinor },
      anchors: { customerProfileId: customerId },
    })
    return this.getCustomerCredit(customerId)
  }

  private async entriesOf(
    profileId: string,
    query: PaginatedQuery,
  ): Promise<{ data: CreditEntryDto[]; total: number }> {
    const { rows, extra, total } = await this.credit.entries(this.txHost.tx, profileId, pageOf(query))
    return { data: this.mapper.mapArrayEntryToDto(rows, extra), total }
  }

  /** The caller's own live profile at this centre; none → 409 PROFILE_NOT_FOUND, which the web answers with onboarding. */
  private async ownProfile(): Promise<string> {
    const tx = this.txHost.tx
    const id = await ownProfileId(tx, { subject: this.actors.get().subject, centreId: this.centre().id })
    const live =
      id === null ? null : await tx.customerProfile.findFirst({ where: { id, ...LIVE_PROFILE }, select: { id: true } })
    if (live === null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PROFILE_NOT_FOUND,
        'You have no profile at this centre yet.',
      )
    return live.id
  }

  /** Another centre's or an unknown id → 404 (RLS, XC-3); a merged duplicate → the survivor, as the card answers. */
  private async assertStaffCanRead(customerId: string): Promise<void> {
    const { mergedIntoId } = await this.txHost.tx.customerProfile.findUniqueOrThrow({
      where: { id: customerId },
      select: { mergedIntoId: true },
    })
    if (mergedIntoId !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_MERGED,
        'This customer was merged into another profile.',
        [mergedIntoId],
      )
  }

  /** The rule as it holds for this person: with no e-mail no warning can go out, so their credit does not lapse (§2.8). */
  private async rulesFor(profileId: string, rules: CreditRules): Promise<CreditRules> {
    const { emailNormalized } = await this.txHost.tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { emailNormalized: true },
    })
    return emailNormalized === null ? { ...rules, expiryMonths: null } : rules
  }

  /** What `gateway` needs (credit design §4): an active account, the company gate, an e-mail or phone to send it to. */
  private async canPayOnline(profileId: string): Promise<boolean> {
    if (!this.centre().modules.onlinePayments) return false
    const tx = this.txHost.tx
    const account = await tx.paymentGatewayAccount.findFirst({ where: { archivedAt: null }, select: { id: true } })
    if (account === null || !(await this.company.isComplete(tx))) return false
    const { emailNormalized, phoneE164 } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { emailNormalized: true, phoneE164: true },
    })
    return emailNormalized !== null || phoneE164 !== null
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A credit route ran without a resolved centre.')
    return centre
  }
}
