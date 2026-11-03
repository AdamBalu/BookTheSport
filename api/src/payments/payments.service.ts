import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  ActorKind,
  BookingStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  PersonRelation,
  Prisma,
  Tender,
} from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import {
  BookingPaymentService,
  GATEWAY_MINIMUM_MINOR,
  PaymentChannelEnum,
  PayOrderDto,
  TenderReservation,
} from '../booking/bookings/booking-payment.service'
import { CompanyService } from '../centre/company/company.service'
import { BillingDocumentDto, billingDocumentToDto } from '../common/dto/billing-document.dto'
import { ErrorCodeEnum } from '../common/dto/error.dto'
import { PaginatedQuery } from '../common/dto/paginator.dto'
import { AppException } from '../common/exceptions/app.exception'
import { AppConfigService } from '../config/app-config.service'
import { mergedProfileIds } from '../customer/merged-profiles'
import { OnlineStandingService } from '../customer/online-standing'
import { ownProfileId } from '../customer/own-profile'
import { logSafeReason } from '../logging/log-safe-reason'
import { CustomLogger } from '../logging/logger.service'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { BillingService } from '../sales/billing/billing.service'
import { LedgerService } from '../sales/ledger/ledger.service'
import { protectingPaymentWhere } from '../sales/orders/orders.service'
import { AllocatedPart } from '../sales/payments/allocation'
import { TenantTx } from '../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../tenancy/centre-context.store'
import { TenantDb } from '../tenancy/tenant-db.service'
import { webOriginOf } from '../utils/web-origin.utils'
import { PAYMENT_RETURN_PATH } from './config'
import { InvoiceRequestDto } from './desk/desk-payments.dto'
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
import { MyPaymentDto, PaymentStartDto, PayOnlineDto } from './payments.dto'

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

/** A booking on which paying later is still paying for something played or to be played (BKG-5). */
const CONFIRMED: BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
  BookingStatus.completed,
]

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

/** A `Payment` about to be written: paying later here, a top-up or a product on their cards. */
export interface OrderPayment {
  profileId: string
  updatedBy: string | null
  parts: readonly AllocatedPart[]
  amountMinor: number
  /** 1–16 characters, as the gateway requires. */
  label: string
  channel: PaymentChannelEnum
  /** Credit this payment draws once paid (credit design §2.4); nothing without one. */
  creditReservedMinor?: number
  /** What makes a repeat of the request answer this payment; only a route with a replay names one. */
  clientRequestId?: string
  /** What the payment was started on, where its delivery must not read what stands at `PAID`. */
  checkoutSnapshot?: Prisma.InputJsonValue
}

/** A `write` that needs no gateway: it has its answer, a replay's or a payment settled in its own transaction. */
export interface AnsweredOrder<A> {
  answered: A
}

const methodUnavailable = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
    'This payment method is not available for this booking.',
  )
const nothingDue = () => new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.NOTHING_DUE, 'Nothing is due here.')
const paymentNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The payment was not found.')
const gatewayUnavailable = () =>
  new AppException(
    HttpStatus.BAD_GATEWAY,
    ErrorCodeEnum.GATEWAY_UNAVAILABLE,
    'The payment gateway is not answering. Try again, or choose another way to pay.',
  )
const attemptEnded = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.PAYMENT_ATTEMPT_ENDED,
    'This payment was cancelled in the meantime. Start it again if you still want to pay.',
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
    private readonly company: CompanyService,
    private readonly standing: OnlineStandingService,
    private readonly ledger: LedgerService,
    private readonly credentials: GatewayCredentialsService,
    private readonly confirmer: PaymentConfirmer,
    private readonly billing: BillingService,
    private readonly mapper: PaymentMapper,
    private readonly deskMapper: DeskPaymentsMapper,
    private readonly logger: CustomLogger,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  /** `POST /bookings/orders/:orderId/pay`: prepare, then the gateway outside any transaction, then record (§2.5). */
  async startForHeldOrder(orderId: string, body: PayOrderDto, ip: string): Promise<PaymentStartDto> {
    const centre = this.centre()
    const now = new Date()
    const start = await this.tenantDb.run(centre.id, async (tx) => {
      const prepared = await this.bookingPayments.prepare(orderId, body, now, ip)
      return this.writeStart(
        tx,
        centre,
        {
          profileId: prepared.profileId,
          updatedBy: prepared.accountId,
          parts: prepared.parts,
          amountMinor: prepared.amountMinor,
          label: `Rez. ${orderId.slice(0, 8)}`,
          channel: body.channel,
        },
        {
          holdExpiresAt: prepared.holdExpiresAt,
          heldOrderId: orderId,
          creditReservedMinor: prepared.creditDrawMinor,
          reservation: prepared.reservation,
          checkoutSnapshot: prepared.snapshot as unknown as Prisma.InputJsonValue,
        },
      )
    })
    return this.startAtGateway(centre.id, start)
  }

  /**
   * An online payment with no hold (§2.12, credit design §8.1, passes design): `write` runs first in the tenant
   * transaction, so a sale writes its order there and says what to charge; it may name no booking, and its `label` is its
   * own. The one "at most one live payment per profile" check stands here. Then the gateway, outside any transaction.
   */
  async startForOrder(write: (tx: TenantTx) => Promise<OrderPayment>): Promise<PaymentStartDto> {
    const centre = this.centre()
    const now = new Date()
    const start = await this.tenantDb.run(centre.id, async (tx) =>
      this.writeOrderStart(tx, centre, await write(tx), now),
    )
    return this.startAtGateway(centre.id, start)
  }

  /** `startForOrder` for a `write` that may find no gateway is needed: its answer then ends the start, in its transaction. */
  async startOrAnswer<A>(
    write: (tx: TenantTx) => Promise<OrderPayment | AnsweredOrder<A>>,
  ): Promise<PaymentStartDto | AnsweredOrder<A>> {
    const centre = this.centre()
    const now = new Date()
    const start = await this.tenantDb.run(centre.id, async (tx) => {
      const payment = await write(tx)
      return 'answered' in payment ? payment : this.writeOrderStart(tx, centre, payment, now)
    })
    return 'answered' in start ? start : this.startAtGateway(centre.id, start)
  }

  private async writeOrderStart(
    tx: TenantTx,
    centre: ResolvedCentre,
    payment: OrderPayment,
    now: Date,
  ): Promise<GatewayStart> {
    await this.assertNoLiveOrderPayment(tx, payment.profileId, now)
    if (!(await this.company.isComplete(tx)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
    if (payment.amountMinor < GATEWAY_MINIMUM_MINOR[centre.currency]) throw methodUnavailable()
    return this.writeStart(tx, centre, payment, {
      holdExpiresAt: null,
      heldOrderId: null,
      ...(payment.checkoutSnapshot === undefined ? {} : { checkoutSnapshot: payment.checkoutSnapshot }),
      creditReservedMinor: payment.creditReservedMinor ?? 0,
    })
  }

  /** `POST /me/orders/:orderId/payments`: all that is outstanding on the caller's own confirmed order (BKG-5). */
  startForOwnOrder(orderId: string, body: PayOnlineDto): Promise<PaymentStartDto> {
    return this.startForOrder(async (tx) => {
      const caller = await this.payingCaller(tx)
      const order = await tx.order.findFirst({
        where: { id: orderId, customerProfileId: { in: caller.profileIds } },
        select: { bookings: { select: { status: true, activity: { select: { paymentMethods: true } } } } },
      })
      if (!order) throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The order was not found.')
      if (order.bookings.some(({ activity }) => !activity.paymentMethods.includes(PaymentMethod.gateway)))
        throw methodUnavailable()
      if (!order.bookings.some(({ status }) => CONFIRMED.includes(status))) throw nothingDue()
      return this.payLaterStart(caller, await this.ledger.payableRows(tx, orderId), `Rez. ${orderId.slice(0, 8)}`, body)
    })
  }

  /**
   * `POST /me/debts/payments`: every past-due row of the caller, no selection (BKG-13). Clearing what is owed is no sale, so
   * a staff block does not refuse it, as it does not refuse paying a debt from credit (Credit plan's running notes).
   */
  startForDebts(body: PayOnlineDto): Promise<PaymentStartDto> {
    return this.startForOrder(async (tx) => {
      const caller = await this.callerHere(tx)
      const rows = await this.ledger.owedRows(tx, caller.profileIds, new Date())
      return this.payLaterStart(caller, rows, `Dluh ${(rows[0]?.orderId ?? '').slice(0, 8)}`, body)
    })
  }

  /** `GET /me/payments`: the page and its total in one transaction. */
  @Transactional()
  async getAll(query: PaginatedQuery): Promise<{ data: MyPaymentDto[]; total: number }> {
    return this.pageOf(await this.ownProfileIds(this.txHost.tx), query)
  }

  /**
   * `GET /customers/:customerId/payments`: the same list as the customer's own, a merged duplicate's on the survivor. An
   * anonymised profile's money stays (§7.4), its PDFs until the retention sweep. No way to the gateway at the desk.
   */
  async getOfCustomer(customerId: string, query: PaginatedQuery): Promise<{ data: MyPaymentDto[]; total: number }> {
    const page = await this.pageOf(await this.customerProfileIds(customerId), query)
    for (const payment of page.data) payment.redirectUrl = null
    return page
  }

  /** `GET /me/billing-documents/imported`: the documents the old system issued to the caller, under "Moje platby". */
  @Transactional()
  async getImportedDocuments(query: PaginatedQuery): Promise<{ data: BillingDocumentDto[]; total: number }> {
    return this.importedPageOf(await this.ownProfileIds(this.txHost.tx), query)
  }

  /** `GET /customers/:customerId/billing-documents/imported`: the same list on the card, a merged duplicate's on the survivor. */
  @Transactional()
  async getImportedDocumentsOfCustomer(
    customerId: string,
    query: PaginatedQuery,
  ): Promise<{ data: BillingDocumentDto[]; total: number }> {
    return this.importedPageOf(await this.customerProfileIds(customerId), query)
  }

  /** The card's customer and the duplicates merged into it; a merged duplicate's own card answers 409 with its survivor. */
  private async customerProfileIds(customerId: string): Promise<string[]> {
    const tx = this.txHost.tx
    const { mergedIntoId } = await tx.customerProfile.findUniqueOrThrow({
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
    return [customerId, ...(await mergedProfileIds(tx, customerId))]
  }

  /**
   * Data migration design §3.3 stage F: a document the import brought has neither payment nor refund, which every native
   * one has, so it is found by its subject. Newest first; the id makes the order total. Its buyer is never read: past its
   * retention the number stays and the PDF goes (`ready` false), as on a native one.
   */
  private async importedPageOf(
    profileIds: string[],
    query: PaginatedQuery,
  ): Promise<{ data: BillingDocumentDto[]; total: number }> {
    const tx = this.txHost.tx
    const where = { subjectProfileId: { in: profileIds }, paymentId: null, refundId: null }
    const rows = await tx.billingDocument.findMany({
      where,
      select: {
        id: true,
        number: true,
        kind: true,
        issuedAt: true,
        totalMinor: true,
        currency: true,
        testMode: true,
        renderedAt: true,
        documentId: true,
      },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    return { data: rows.map(billingDocumentToDto), total: await tx.billingDocument.count({ where }) }
  }

  private async pageOf(profileIds: string[], query: PaginatedQuery): Promise<{ data: MyPaymentDto[]; total: number }> {
    const tx = this.txHost.tx
    const where = { customerProfileId: { in: profileIds }, status: { in: LISTED } }
    // By the date the row shows. The id makes the order total, so a page boundary neither repeats nor loses a row. No
    // index of its own: one customer's payments, found through (centre, profile), are few enough to sort.
    const page = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM payment
      WHERE customer_profile_id = ANY(${profileIds}::uuid[]) AND status::text = ANY(${LISTED}::text[])
      ORDER BY COALESCE(paid_at, created_at) DESC, id DESC
      LIMIT ${query.pageSize} OFFSET ${query.pageNumber * query.pageSize}`
    const rows = await tx.payment.findMany({
      where: { id: { in: page.map(({ id }) => id) } },
      select: MY_PAYMENT_SELECT,
    })
    const rowOf = new Map(rows.map((row) => [row.id, row]))
    return {
      data: this.mapper.mapArrayMyPaymentToDto(page.flatMap(({ id }) => rowOf.get(id) ?? [])),
      total: await tx.payment.count({ where }),
    }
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
          reason: logSafeReason(err),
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
          reason: logSafeReason(err),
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

  /** What a customer pays later: each share in full, as the server reads it (XC-8). */
  private payLaterStart(
    caller: { profileId: string; accountId: string },
    rows: readonly { orderId: string; duePartId: string; bookingId: string | null; outstandingMinor: number }[],
    label: string,
    body: PayOnlineDto,
  ): OrderPayment {
    if (rows.length === 0) throw nothingDue()
    return {
      profileId: caller.profileId,
      updatedBy: caller.accountId,
      parts: rows.map(({ orderId, duePartId, bookingId, outstandingMinor }) => ({
        orderId,
        orderDuePartId: duePartId,
        bookingId,
        amountMinor: outstandingMinor,
      })),
      amountMinor: rows.reduce((sum, row) => sum + row.outstandingMinor, 0),
      label,
      channel: body.channel,
    }
  }

  /** The caller paying for themselves online: a staff block sends them to the desk (ADR-0064, CUS-7). */
  async payingCaller(tx: TenantTx): Promise<{ profileId: string; profileIds: string[]; accountId: string }> {
    const caller = await this.callerHere(tx)
    await this.assertOnlineAllowed(tx, caller.profileId)
    return caller
  }

  /** The staff block's one refusal on an online sale (ADR-0064, CUS-7). */
  async assertOnlineAllowed(tx: TenantTx, profileId: string): Promise<void> {
    if (await this.standing.onlineBlocked(tx, profileId))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BOOKING_BLOCKED,
        'Online payment is paused for you at this centre: please pay at the reception.',
      )
  }

  private async callerHere(tx: TenantTx): Promise<{ profileId: string; profileIds: string[]; accountId: string }> {
    const { subject } = this.actors.get()
    const account = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
    const [profileId, ...merged] = await this.ownProfileIds(tx)
    if (!account || profileId === undefined)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PROFILE_NOT_FOUND,
        'You have no profile at this centre yet.',
      )
    return { profileId, profileIds: [profileId, ...merged], accountId: account.id }
  }

  /** The gateway requires a way to reach the payer (§5.4). A held order learns this from the checkout's options. */
  async assertPayerReachable(tx: TenantTx, profileId: string, message: string): Promise<void> {
    const { emailNormalized, phoneE164 } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { emailNormalized: true, phoneE164: true },
    })
    if (emailNormalized === null && phoneE164 === null)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, message)
  }

  /**
   * At most one live payment per profile on the routes with no hold (§2.12): the profile's row lock makes two parallel
   * starts wait, and the second finds the first. A payment reconcile has given up on no longer counts, so it can't
   * lock a customer out for good. The id lets a page go to the payment in question.
   */
  async assertNoLiveOrderPayment(tx: TenantTx, profileId: string, now: Date): Promise<void> {
    await this.lockPayer(tx, profileId)
    const live = await tx.payment.findFirst({
      where: {
        customerProfileId: profileId,
        heldOrderId: null,
        tender: Tender.gateway,
        ...protectingPaymentWhere(now),
      },
      select: { id: true },
    })
    if (live)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PAYMENT_IN_PROGRESS,
        'A payment is already in progress. Finish or cancel it first.',
        [live.id],
      )
  }

  /**
   * The profile's row lock of `assertNoLiveOrderPayment`. `FOR NO KEY UPDATE`, which foreign keys don't wait for: a start
   * that draws credit holds this and then waits for the credit account, while a spend holds the account and inserts its
   * `Payment`, whose foreign key would wait for a stronger lock on this row. That would be a deadlock.
   */
  async lockPayer(tx: TenantTx, profileId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${profileId}::uuid FOR NO KEY UPDATE`
  }

  /** The `Payment` and its parts, `created`, on the centre's active account, and what the gateway will be asked. */
  private async writeStart(
    tx: TenantTx,
    centre: ResolvedCentre,
    payment: OrderPayment,
    extra: {
      holdExpiresAt: Date | null
      heldOrderId: string | null
      checkoutSnapshot?: Prisma.InputJsonValue
      creditReservedMinor?: number
      reservation?: TenderReservation
    },
  ): Promise<GatewayStart> {
    const active = await this.credentials.active(tx, PROVIDER)
    if (!active) throw methodUnavailable()
    const { id } = await tx.payment.create({
      data: {
        centreId: centre.id,
        customerProfileId: payment.profileId,
        gatewayAccountId: active.accountId,
        heldOrderId: extra.heldOrderId,
        tender: Tender.gateway,
        provider: PROVIDER,
        channel: payment.channel,
        status: PaymentStatus.created,
        amountMinor: payment.amountMinor,
        creditReservedMinor: extra.creditReservedMinor ?? 0,
        ...(payment.clientRequestId === undefined ? {} : { clientRequestId: payment.clientRequestId }),
        ...extra.reservation,
        currency: centre.currency,
        testMode: active.testMode,
        ...(extra.checkoutSnapshot === undefined ? {} : { checkoutSnapshot: extra.checkoutSnapshot }),
        updatedBy: payment.updatedBy,
      },
      select: { id: true },
    })
    await tx.paymentPart.createMany({
      data: payment.parts.map((part) => ({ ...part, centreId: centre.id, paymentId: id })),
    })
    return {
      paymentId: id,
      credentials: active,
      holdExpiresAt: extra.holdExpiresAt,
      request: await this.gatewayRequest(tx, centre, {
        paymentId: id,
        profileId: payment.profileId,
        amountMinor: payment.amountMinor,
        label: payment.label,
        channel: CHANNELS[payment.channel],
      }),
    }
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
    const { count } = await this.tenantDb.run(centreId, (tx) =>
      tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.created },
        data: {
          status: PaymentStatus.pending,
          providerTransactionId: created.transactionId,
          redirectUrl: created.redirectUrl,
        },
      }),
    )
    if (count === 0) {
      await this.abandonAtGateway(centreId, start, created.transactionId)
      throw attemptEnded()
    }
    return { paymentId, redirectUrl: created.redirectUrl, holdExpiresAt: start.holdExpiresAt }
  }

  /**
   * The attempt ended while the gateway was answering: a cancel from another tab, or reconcile giving up on `created`.
   * Its page is never handed out, and it is cancelled there too. If that does not work the transaction stays open at the
   * gateway, so its id goes on the row: a push finds it, and reconcile asks until the gateway's own expiry has ended it.
   */
  private async abandonAtGateway(centreId: string, start: GatewayStart, transactionId: string): Promise<void> {
    const { paymentId } = start
    const answer = await gatewayOf(this.gateways, PROVIDER)
      .cancel(start.credentials, transactionId)
      .catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    if (answer === 'cancelled') return
    this.logger.errorWithCapture({
      message: 'A payment that ended during its start could not be cancelled at the gateway. Reconcile keeps asking.',
      code: 'PAYMENT_ABANDON_NOT_CANCELLED',
      paymentId,
      reason: answer,
    })
    await this.tenantDb.run(centreId, (tx) =>
      tx.payment.updateMany({
        where: { id: paymentId, providerTransactionId: null },
        data: { providerTransactionId: transactionId },
      }),
    )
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
