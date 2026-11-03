import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { randomBytes } from 'node:crypto'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingSource,
  BookingStatus,
  DuePartPurpose,
  PersonRelation,
  Prisma,
} from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BenefitCardUsesService, OrderCoverage } from '../../benefit-cards/uses/benefit-card-uses.service'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum } from '../../catalogue/availability/availability.types'
import { localPartsOf, todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ConsentService } from '../../customer/consent.service'
import type { Quote } from '../../pricing/engine/pricing.types'
import { orderFingerprint, PricingQuoteService } from '../../pricing/quotes/pricing-quote.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CodeGate, GatedDiscount } from '../../products/codes/code-gate.service'
import { DiscountRuleFacts } from '../../products/discounts/discount-inputs'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { BillingService } from '../../sales/billing/billing.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { DuePartDraft, linesFromQuote, LIVE_PAYMENT_STATUSES, OrdersService } from '../../sales/orders/orders.service'
import { AllocatedPart } from '../../sales/payments/allocation'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { RemainderMethodEnum } from '../availability/booking-availability.enum'
import { withinHorizon } from '../availability/booking-horizon'
import { MyOrderDto } from '../me/my-bookings.dto'
import { orderNotFound } from '../me/my-bookings.service'
import { BY_COURT_DISPLAY_ORDER, MyOrdersService } from '../me/my-orders.service'
import { BookingSettlementService } from '../settlement/booking-settlement.service'
import { rethrowBookingOverlap, slotTaken } from './booking-overlap'
import { effectiveStatus, INACTIVE_STATUSES } from './booking-status'
import { ConfirmOrderDto, CreateHoldDto, HeldOrderDto, PendingPaymentDto } from './bookings.dto'
import { BOOKING_WHEN_SELECT, BookingsMapper, BookingWhenRow } from './bookings.mapper'
import { shareCatalogueRows } from './catalogue-row-locks'
import { BookingCheckoutService, CheckoutOptions, forAmount, settles, withTenders } from './checkout.service'
import { CheckoutCourt, CheckoutSnapshot, pricedFromSnapshot, tenderShares } from './checkout-snapshot'
import { CheckoutTenders, CheckoutTendersService, TenderQuote } from './checkout-tenders.service'
import { buildCoverageCourts } from './coverage-courts'
import { quoteDiscounted } from './discounted-quotes'
import { BookingEligibilityService } from './eligibility.service'
import { HoldEnd, HoldExpiryService } from './hold-expiry.service'
import { bookingConfirmedRow, confirmedEvent } from './order-confirmed'

const MINUTE_MS = 60_000

/**
 * How long a hold outlives its page (`pagehide`, which cannot tell a reload from a closed tab): long enough for a reload
 * on a bad connection, short enough that a closed tab gives the time back soon. Never lengthens a hold.
 */
export const DEFERRED_RELEASE_MS = 30_000

/** A payment starting grows the hold past the gateway's own 30-minute expiry (payments design §2.5). */
const PAYMENT_HOLD_MS = 35 * MINUTE_MS
/** Payments design §2.5: attempts per order, failed and cancelled ones included. */
const MAX_PAYMENT_ATTEMPTS = 3

/** The caller's profile at this centre, as the booking rules read it. */
const PROFILE_SELECT = {
  id: true,
  centreId: true,
  language: true,
  trustedPayLater: true,
  people: { where: { relation: PersonRelation.self }, select: { id: true }, take: 1 },
} satisfies Prisma.CustomerProfileSelect

type CallerProfile = Prisma.CustomerProfileGetPayload<{ select: typeof PROFILE_SELECT }>

interface Caller {
  accountId: string
  profile: CallerProfile
}

/** What the order routes read of each booking of the caller's order. */
const ORDER_BOOKING_SELECT = {
  ...BOOKING_WHEN_SELECT,
  activityId: true,
  resourceId: true,
  status: true,
  holdExpiresAt: true,
  originalHoldExpiresAt: true,
  version: true,
} satisfies Prisma.BookingSelect

type OrderBooking = Prisma.BookingGetPayload<{ select: typeof ORDER_BOOKING_SELECT }>

/** A booking of the order with its quote, in court display order. */
interface PricedBooking {
  row: BookingWhenRow
  quote: Quote
}

/** What a confirmation or a payment found true under its checks: the caller only writes. */
interface CheckedOrder {
  rows: OrderBooking[]
  priced: PricedBooking[]
  totalMinor: number
  coverage: OrderCoverage | null
  /** The code asked for, through the gate; a confirmation redeems it. */
  discount: GatedDiscount | null
  /** Steps 2 and 3 of the tender order, for what a confirmation applies (passes design §4.1). */
  tenders: CheckoutTenders
  /** The courts as those steps read them, by booking id. */
  tenderQuotes: TenderQuote[]
  /** Step 4: what credit draws of what they leave, re-read under its lock; 0 without a draw (credit design §2.4). */
  creditDrawMinor: number
}

/** A confirmation's body without its method: what the checks need of it. */
type OrderChoices = Omit<ConfirmOrderDto, 'remainder'>

/** What a payment start takes from the booking side (payments design §2.5 step 1). */
export interface PaymentDraft {
  profileId: string
  accountId: string
  duePartId: string
  /** The latest expiry of the order's holds. */
  holdExpiresAt: Date
  courts: CheckoutCourt[]
  snapshot: CheckoutSnapshot
  /** The payment's `creditReservedMinor`. */
  creditDrawMinor: number
}

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)
const bookingNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The booking was not found.')
const notHeld = () =>
  conflict(ErrorCodeEnum.BOOKING_NOT_HELD, 'The booking is no longer held: it was confirmed or released.')
const invalidLength = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_BOOKING_LENGTHS, message)
const archived = (message: string) => conflict(ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, message)

const profileNotFound = () => conflict(ErrorCodeEnum.PROFILE_NOT_FOUND, 'You have no profile at this centre yet.')
const methodUnavailable = () =>
  conflict(ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, 'This payment method is not available for this booking.')
const prepayOnly = () =>
  conflict(
    ErrorCodeEnum.ONLINE_PAYMENT_UNAVAILABLE,
    'This booking must be paid in advance, and online payment is not available yet; book at the reception.',
  )
const holdExpired = () =>
  conflict(ErrorCodeEnum.HOLD_EXPIRED, 'The time held for this booking ran out; choose the time again.')

/**
 * A confirmation that lost a race: a version-checked update matched nothing (P2025, never the global 404) or the
 * draft was no longer a live hold when it was replaced (`replaceDraft`'s BOOKING_NOT_HELD). Anything else is not one.
 */
const isLostRace = (error: unknown): boolean =>
  (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') ||
  (error instanceof AppException && error.code === ErrorCodeEnum.BOOKING_NOT_HELD)

const totalOf = (priced: readonly { quote: { totalMinor: number } }[]): number =>
  priced.reduce((total, { quote }) => total + quote.totalMinor, 0)

const byDisplayOrder = (a: { id: string; sortOrder: number }, b: { id: string; sortOrder: number }): number =>
  a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** The order fingerprint of the quotes in display order, computed as the price check shows it (design §18.3). */
const fingerprintOf = (priced: readonly PricedBooking[]): string =>
  orderFingerprint(
    priced[0]?.quote.currency ?? '',
    priced.map(({ row, quote }) => ({
      resourceId: row.resource.id,
      startsAt: row.startsAt,
      minutes: minutesOf(row),
      fingerprint: quote.fingerprint,
      totalMinor: quote.totalMinor,
    })),
  )

/** One court of a hold with its own window (owner 2026-10-30: each court of an order may have its own time). */
interface HoldWindow {
  resourceId: string
  startsAt: Date
  endsAt: Date
  minutes: number
}

const minutesOf = (row: { startsAt: Date; endsAt: Date }): number =>
  Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS)

/** The latest end of the windows: the confirmed order's charge is due when its last court ends. */
const lastEndOf = (rows: readonly { endsAt: Date }[]): Date =>
  new Date(Math.max(...rows.map((row) => row.endsAt.getTime())))

/** The hold's courts as windows: `items`, or the shorthand of one time on `resourceIds` (the DTO allows one form). */
function windowsOf(body: CreateHoldDto): HoldWindow[] {
  const items =
    body.items ??
    (body.resourceIds ?? []).map((resourceId) => ({
      resourceId,
      startsAt: body.startsAt ?? '',
      minutes: body.minutes ?? 0,
    }))
  return items.map(({ resourceId, startsAt, minutes }) => {
    const start = new Date(startsAt)
    return { resourceId, startsAt: start, endsAt: new Date(start.getTime() + minutes * MINUTE_MS), minutes }
  })
}

/**
 * Holds, confirmation and release of an order of 1–`courtLimit` courts (design §5.2, §18.4; BKG-2, BKG-4, XC-7, XC-12,
 * PRC-7). Everything runs in the request's tenant transaction, so a hold, a confirmation or a release writes all its
 * courts or nothing. The exclusion constraint `booking_no_overlap` is the overlap guarantee; the pre-check is a
 * courtesy. A hold is a draft order (ERD Choice 44) with one booking per court: its lines (per booking) and its one
 * charge part are replaced while it is held and frozen at confirmation, which re-quotes every booking and compares the
 * order fingerprint the customer saw.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
    private readonly pricing: PricingQuoteService,
    private readonly orders: OrdersService,
    private readonly eligibility: BookingEligibilityService,
    private readonly checkout: BookingCheckoutService,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly holds: HoldExpiryService,
    private readonly consents: ConsentService,
    private readonly codes: CodeGate,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly mapper: BookingsMapper,
    private readonly myOrders: MyOrdersService,
    private readonly holdings: HoldingsService,
    private readonly credit: CreditService,
    private readonly creditSpend: CreditSpendService,
    private readonly tenders: CheckoutTendersService,
    private readonly bookingSettlement: BookingSettlementService,
    private readonly billing: BillingService,
  ) {}

  /** `POST /bookings` (design §18.4 steps 1–10): one order of N bookings, written atomically. */
  @Transactional()
  async hold(body: CreateHoldDto): Promise<HeldOrderDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const centre = this.centre()
    const caller = await this.requireCaller()
    // Holds of one profile run one at a time, so a parallel hold waits here and then counts the courts held before it
    // instead of both passing the court limit (step 5). Row lock, released at commit.
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${caller.profile.id}::uuid FOR UPDATE`
    await this.eligibility.assertCanBook(tx, caller.profile.id, now)
    const requested = windowsOf(body)
    const courts = await this.assertBookable(body.activityId, requested, caller.profile.id, now)
    const [first] = courts
    if (!first) throw new Error('A hold has at least one court (validated by CreateHoldDto).')

    const courtMinutes = courts.map((court) => court.minutes)
    const checkout = await this.checkoutOf(caller.profile, body.activityId, first.startsAt, courtMinutes, now)
    // A customer who must prepay can still finish with cards, a pass, a voucher (benefit-cards §2.4, passes §4.1) or credit.
    const passes = this.passContextOf(caller.profile, body.activityId, first.startsAt, now)
    const finishes = checkout.benefitOffers.length > 0 || checkout.voucherAccepted || checkout.credit !== null
    if (
      checkout.remainderMethods.length === 0 &&
      !finishes &&
      !(await this.tenders.hasPassOffer(tx, passes, courtMinutes))
    )
      throw prepayOnly()
    await this.assertCourtsLeft(caller, courts.length, first.startsAt, now)

    for (const court of courts) await this.holds.expireStale(tx, court, now)
    const taken = await tx.booking.findMany({
      where: {
        OR: courts.map(({ resourceId, startsAt, endsAt }) => ({
          resourceId,
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        })),
        status: { notIn: [...INACTIVE_STATUSES] },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
      },
      select: { resourceId: true },
      distinct: ['resourceId'],
      orderBy: { resourceId: 'asc' },
    })
    const takenIds = new Set(taken.map((booking) => booking.resourceId))
    if (takenIds.size > 0) throw slotTaken(requested.map((court) => court.resourceId).filter((id) => takenIds.has(id)))

    const quotes: (HoldWindow & { quote: Quote })[] = []
    for (const court of courts) {
      const { quote } = await this.pricing.quote(
        {
          activityId: body.activityId,
          resourceId: court.resourceId,
          startsAt: court.startsAt,
          minutes: court.minutes,
          addOns: [],
          customerProfileId: caller.profile.id,
          onlineOnly: true,
        },
        now,
      )
      quotes.push({ ...court, quote })
    }
    const settings = await tx.centreSettings.findFirstOrThrow({ select: { holdMinutes: true } })
    const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null }, select: { id: true } })
    const holdExpiresAt = new Date(now.getTime() + settings.holdMinutes * MINUTE_MS)
    const totalMinor = quotes.reduce((total, { quote }) => total + quote.totalMinor, 0)
    const payable = await this.tenders.withOffers(
      tx,
      forAmount(checkout, totalMinor),
      passes,
      quotes.map(({ resourceId, minutes, quote }) => ({ key: resourceId, minutes, quote, cardsMinor: 0 })),
    )
    if (
      payable.remainderMethods.length === 0 &&
      payable.benefitOffers.length === 0 &&
      payable.passOffers.length === 0 &&
      !payable.voucherAccepted
    )
      throw prepayOnly()
    const part = { purpose: DuePartPurpose.charge, amountMinor: totalMinor, dueAt: holdExpiresAt }
    const updatedBy = caller.accountId
    const order = await this.orders.createDraft(tx, {
      centreId: centre.id,
      payerProfileId: caller.profile.id,
      currency: centre.currency,
      createdByStaffId: null,
      part,
      updatedBy,
    })
    const priced: PricedBooking[] = []
    for (const { resourceId, startsAt, endsAt, quote } of quotes) {
      const row = await tx.booking
        .create({
          data: {
            centreId: centre.id,
            resourceId,
            activityId: body.activityId,
            orderId: order.id,
            bookerProfileId: caller.profile.id,
            cancellationPolicyId: policy.id,
            status: BookingStatus.held,
            source: BookingSource.online,
            startsAt,
            endsAt,
            holdExpiresAt,
            qrToken: randomBytes(32).toString('base64url'),
            pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
            updatedBy,
          },
          select: BOOKING_WHEN_SELECT,
        })
        .catch((err: unknown) => rethrowBookingOverlap(err, [resourceId]))
      await tx.bookingParticipant.create({
        data: { centreId: centre.id, bookingId: row.id, personId: this.selfPersonId(caller.profile), updatedBy },
      })
      await tx.bookingEvent.create({
        data: {
          centreId: centre.id,
          bookingId: row.id,
          kind: BookingEventKind.created,
          toStatus: BookingStatus.held,
          actorKind: ActorKind.customer,
          actorAccountId: caller.accountId,
        },
      })
      priced.push({ row, quote })
    }
    await this.orders.replaceDraft(tx, order.id, {
      lines: priced.flatMap(({ row, quote }) => linesFromQuote(quote, row.id)),
      part,
      updatedBy,
      now,
    })
    return this.heldOrder(order.id, priced, {
      caller,
      checkout: payable,
      activityId: body.activityId,
      holdExpiresAt,
      pendingPayment: null,
      now,
    })
  }

  /**
   * `GET /bookings/orders/:orderId`: the held order as the checkout reloads it, re-quoted without add-ons. The page is
   * back, so a deferred release is off and the hold keeps its original expiry. While a payment is live the answer is its
   * stored draft, so a reload resumes it at the price it is paying (payments design §2.5).
   */
  @Transactional()
  async getOrder(orderId: string): Promise<HeldOrderDto> {
    const now = new Date()
    const caller = await this.requireCaller()
    const held = await this.heldOrderBookings(caller, orderId, now)
    const { first, rows } = await this.pageIsBack(orderId, held, caller.accountId, now)
    const checkout = await this.checkoutOf(caller.profile, first.activityId, first.startsAt, rows.map(minutesOf), now)
    const live = await this.txHost.tx.payment.findFirst({
      where: { heldOrderId: orderId, status: { in: [...LIVE_PAYMENT_STATUSES] } },
      select: { id: true, redirectUrl: true, checkoutSnapshot: true, creditReservedMinor: true },
    })
    const priced =
      live === null ? await this.quoteEach(caller, rows, [], now) : pricedFromSnapshot(rows, live.checkoutSnapshot)
    return this.heldOrder(orderId, priced, {
      caller,
      checkout: await this.tenders.withOffers(
        this.txHost.tx,
        forAmount(checkout, totalOf(priced)),
        this.passContextOf(caller.profile, first.activityId, first.startsAt, now),
        priced.map(({ row, quote }) => ({ key: row.resource.id, minutes: minutesOf(row), quote, cardsMinor: 0 })),
      ),
      activityId: first.activityId,
      holdExpiresAt: first.holdExpiresAt ?? now,
      pendingPayment:
        live === null
          ? null
          : { paymentId: live.id, redirectUrl: live.redirectUrl, creditDrawMinor: live.creditReservedMinor },
      now,
    })
  }

  /** `POST /bookings/orders/:orderId/confirm` (design §18.4): every booking of the order is confirmed, or none. */
  @Transactional()
  async confirm(orderId: string, body: ConfirmOrderDto, ip: string): Promise<MyOrderDto> {
    const tx = this.txHost.tx
    const now = new Date()
    // Paying has its own route, because it leaves the order held (payments design §4).
    if (body.remainder === RemainderMethodEnum.GATEWAY) throw methodUnavailable()
    const caller = await this.requireCaller()
    const { rows, priced, totalMinor, coverage, discount, tenders, tenderQuotes, creditDrawMinor } =
      await this.checkedOrder(caller, orderId, body, body.remainder, now, ip)

    const updatedBy = caller.accountId
    const part = { purpose: DuePartPurpose.charge, amountMinor: totalMinor, dueAt: lastEndOf(rows) }
    // The version checks make the draft replacement safe: a concurrent confirmation, release or sweep that won changed
    // a version, an update matches nothing, and the whole transaction (every court) rolls back with the reason (409).
    await this.freeze(orderId, rows, { priced, coverage }, part, body.remainder, updatedBy, now).catch(
      async (err: unknown) => {
        if (isLostRace(err)) throw await this.whyOrderNotHeld(rows, now)
        throw err
      },
    )
    if (coverage !== null)
      await this.benefitCards.declare(tx, { order: coverage, centreId: caller.profile.centreId, updatedBy })
    for (const row of rows) {
      const cards = coverage?.courts.find((court) => court.bookingId === row.id)?.cards ?? 0
      await tx.bookingEvent.create({
        data: {
          centreId: caller.profile.centreId,
          bookingId: row.id,
          ...confirmedEvent(coverage?.providerId ?? null, cards),
          actorKind: ActorKind.customer,
          actorAccountId: caller.accountId,
        },
      })
    }
    await tx.notificationOutbox.createMany({
      data: [bookingConfirmedRow(caller.profile, orderId, now)],
      skipDuplicates: true,
    })
    await this.settlement.bookingConfirmed(tx, { orderId, totalMinor })
    if (discount !== null)
      await this.codes.redeem(tx, discount, { orderId, customerProfileId: caller.profile.id, updatedBy })
    const voucherPayment = await this.tenders.apply(tx, tenders, {
      ...this.passContextOf(caller.profile, rows[0]?.activityId ?? '', rows[0]?.startsAt ?? now, now),
      orderId,
      centreId: caller.profile.centreId,
      updatedBy,
      courts: tenderQuotes,
    })
    const creditPayment =
      creditDrawMinor === 0
        ? null
        : await this.creditSpend.spendOnline(tx, {
            profileId: caller.profile.id,
            parts: await this.creditPartsOf(orderId, tenderQuotes, tenders, creditDrawMinor),
            amountMinor: creditDrawMinor,
            actor: { kind: ActorKind.customer, staffId: null },
            updatedBy,
            clientRequestId: null,
            paidAt: now,
          })
    // A tender may have settled them; `none` with nothing to settle is paid as well. The receipts' numbers come last (§6).
    if (
      body.remainder === RemainderMethodEnum.NONE ||
      tenders.pass !== null ||
      voucherPayment !== null ||
      creditPayment !== null
    )
      await this.bookingSettlement.syncPaid(
        tx,
        rows.map((row) => row.id),
        { kind: ActorKind.customer, accountId: caller.accountId },
        now,
      )
    if (voucherPayment !== null) await this.billing.issueReceipt(tx, voucherPayment)
    if (creditPayment !== null) await this.billing.issueReceipt(tx, creditPayment)
    return this.myOrders.toDto(orderId, caller.profile.id, now)
  }

  /** Step 4's share of the courts: what the pass or the cards and then the voucher leave, in display order (§2.4). */
  private async creditPartsOf(
    orderId: string,
    courts: readonly TenderQuote[],
    tenders: CheckoutTenders,
    drawMinor: number,
  ): Promise<AllocatedPart[]> {
    const { id: duePartId } = await this.txHost.tx.orderDuePart.findFirstOrThrow({
      where: { orderId, purpose: DuePartPurpose.charge },
      select: { id: true },
    })
    const open = courts.map(({ key, quote, cardsMinor }) => ({
      bookingId: key,
      coveredMinor: tenders.pass?.courts.find((court) => court.key === key)?.coveredMinor ?? cardsMinor,
      quote,
    }))
    return tenderShares({ orderId, duePartId }, open, drawMinor, tenders.voucher?.amountMinor ?? 0).creditParts
  }

  /**
   * Step 1 of a payment start (payments design §2.5, plan P5), in the caller's tenant transaction: every check a
   * confirmation runs, the order locked, then the draft with the chosen add-ons, due at the last end, and the hold grown
   * past the gateway's expiry. A deferred release is taken back for good: the longer of the original expiry and the new
   * one, and `originalHoldExpiresAt` cleared, so no later read can shorten it and the hold never reads as left.
   */
  async draftForPayment(orderId: string, body: OrderChoices, now: Date, ip: string): Promise<PaymentDraft> {
    const caller = await this.requireCaller()
    const checked = await this.checkedOrder(caller, orderId, body, RemainderMethodEnum.GATEWAY, now, ip)
    const tx = this.txHost.tx
    const attempts = await tx.payment.count({ where: { heldOrderId: orderId } })
    if (attempts >= MAX_PAYMENT_ATTEMPTS)
      throw conflict(ErrorCodeEnum.PAYMENT_ATTEMPTS_EXCEEDED, 'This order has had too many payment attempts.')
    const { rows, priced, coverage, tenders } = checked
    const updatedBy = caller.accountId
    const part = { purpose: DuePartPurpose.charge, amountMinor: checked.totalMinor, dueAt: lastEndOf(rows) }
    let holdExpiresAt = new Date(now.getTime() + PAYMENT_HOLD_MS)
    try {
      await this.orders.replaceDraft(tx, orderId, {
        lines: priced.flatMap(({ row, quote }) => linesFromQuote(quote, row.id)),
        part,
        updatedBy,
        now,
      })
      const grown = new Date(now.getTime() + PAYMENT_HOLD_MS)
      for (const { row, quote } of priced) {
        const current = rows.find((booking) => booking.id === row.id)
        const held = current?.originalHoldExpiresAt ?? current?.holdExpiresAt ?? now
        const expiresAt = held > grown ? held : grown
        if (expiresAt > holdExpiresAt) holdExpiresAt = expiresAt
        await tx.booking.update({
          where: { id: row.id, version: current?.version ?? -1, status: BookingStatus.held },
          data: {
            holdExpiresAt: expiresAt,
            originalHoldExpiresAt: null,
            version: { increment: 1 },
            pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
            updatedBy,
          },
          select: { id: true },
        })
      }
    } catch (err: unknown) {
      if (isLostRace(err)) throw await this.whyOrderNotHeld(rows, now)
      throw err
    }
    const { id: duePartId } = await tx.orderDuePart.findFirstOrThrow({
      where: { orderId, purpose: DuePartPurpose.charge },
      select: { id: true },
    })
    const courts = priced.map(({ row, quote }): CheckoutCourt => {
      const covered = coverage?.courts.find((court) => court.bookingId === row.id)
      const byPass = tenders.pass?.courts.find((court) => court.key === row.id)
      return {
        bookingId: row.id,
        cards: covered?.cards ?? 0,
        coveredMinor: covered?.coveredMinor ?? byPass?.coveredMinor ?? 0,
        quote,
      }
    })
    return {
      creditDrawMinor: checked.creditDrawMinor,
      profileId: caller.profile.id,
      accountId: caller.accountId,
      duePartId,
      holdExpiresAt,
      courts,
      snapshot: {
        totalMinor: checked.totalMinor,
        benefit:
          coverage === null ? null : { providerId: coverage.providerId, minutesPerCard: coverage.minutesPerCard },
        courts: courts.map(({ quote: { trace: _trace, ...quote }, ...court }) => ({ ...court, quote })),
        pass:
          tenders.pass === null
            ? null
            : {
                passId: tenders.pass.passId,
                allowanceId: tenders.pass.allowanceId,
                usesNeeded: tenders.pass.usesNeeded,
                courts: tenders.pass.courts.map(({ key, uses, coveredMinor }) => ({
                  bookingId: key,
                  uses,
                  coveredMinor,
                })),
              },
        voucher:
          tenders.voucher === null || tenders.voucher.amountMinor === 0
            ? null
            : { voucherId: tenders.voucher.voucherId, amountMinor: tenders.voucher.amountMinor },
        discountCodeId: checked.discount?.id ?? null,
      },
    }
  }

  /**
   * What a confirmation and a payment start both check (payments design §2.5), reading the order under its lock with no
   * live payment on it. Nothing here writes but the accepted terms.
   */
  private async checkedOrder(
    caller: Caller,
    orderId: string,
    body: OrderChoices,
    remainder: RemainderMethodEnum,
    now: Date,
    ip: string | null,
  ): Promise<CheckedOrder> {
    const tx = this.txHost.tx
    await this.assertNoPaymentInFlight(caller, orderId)
    const { first, rows } = await this.heldOrderBookings(caller, orderId, now)
    await this.eligibility.assertCanBook(tx, caller.profile.id, now)
    await this.assertWindowsBookable(first.activityId, rows, caller.profile.id, now)
    const checkout = await this.checkoutOf(caller.profile, first.activityId, first.startsAt, rows.map(minutesOf), now)
    // With a tender the method depends on what it leaves to pay, known only once re-quoted below.
    const plain =
      body.benefitCards === undefined &&
      body.pass === undefined &&
      body.voucherCode === undefined &&
      body.discountCode === undefined &&
      body.credit === undefined
    if (plain && !checkout.remainderMethods.includes(remainder)) throw methodUnavailable()
    const discount =
      ip === null || body.discountCode === undefined
        ? null
        : await this.codes.discountFor(tx, body.discountCode, {
            activityId: first.activityId,
            actor: { customerProfileId: caller.profile.id, ip },
            now,
            spending: true,
          })
    await this.consents.acceptTerms(
      { centreId: caller.profile.centreId, customerProfileId: caller.profile.id },
      body.acceptTermsVersion,
    )
    const ids = new Set(rows.map((row) => row.id))
    if (body.addOns.some((addOn) => !ids.has(addOn.bookingId.toLowerCase()))) throw bookingNotFound()

    const priced = await this.quoteEach(caller, rows, body.addOns, now, discount?.rule ?? null)
    const totalMinor = totalOf(priced)
    const fingerprint = fingerprintOf(priced)
    if (fingerprint !== body.expectedFingerprint)
      throw conflict(ErrorCodeEnum.PRICE_CHANGED, 'The price has changed since it was shown.', [
        String(totalMinor),
        fingerprint,
      ])
    const coverage = await this.coverageConfirmed(first.activityId, priced, body)
    const tenderQuotes = priced.map(({ row, quote }): TenderQuote => ({
      key: row.id,
      minutes: minutesOf(row),
      quote,
      cardsMinor: coverage?.courts.find((court) => court.bookingId === row.id)?.coveredMinor ?? 0,
    }))
    // One lock order everywhere: credit, the pass, the voucher (`plan` takes the other two when a payment reserves them).
    if (body.credit !== undefined) await this.credit.lock(tx, caller.profile.id)
    const tenders = await this.tenders.plan(tx, {
      ...this.passContextOf(caller.profile, first.activityId, first.startsAt, now),
      ip,
      reserving: remainder === RemainderMethodEnum.GATEWAY,
      voucherAccepted: checkout.voucherAccepted,
      courts: tenderQuotes,
      discounted: discount !== null,
      cards: coverage !== null,
      passId: body.pass?.passId,
      voucherCode: body.voucherCode,
    })
    if (
      (body.expectedRemainderMinor !== undefined && body.expectedRemainderMinor !== tenders.remainderMinor) ||
      (body.pass !== undefined && body.pass.expectedUses !== tenders.pass?.usesNeeded)
    )
      throw conflict(ErrorCodeEnum.TENDERS_CHANGED, 'The amounts have changed since they were shown.', [
        String(tenders.remainderMinor),
      ])
    const creditDrawMinor = await this.creditDraw(caller, first.activityId, body, tenders.remainderMinor, now)
    const options = withTenders({ ...checkout, credit: null }, tenders.remainderMinor, {
      cards: coverage !== null,
      tender: tenders.pass !== null || tenders.voucher !== null,
      discount: discount !== null,
    })
    if (!settles(options, remainder, tenders.remainderMinor - creditDrawMinor, creditDrawMinor))
      throw methodUnavailable()
    return { rows, priced, totalMinor, coverage, discount, tenders, tenderQuotes, creditDrawMinor }
  }

  /**
   * The draw of a confirmation or a start, decided under the credit lock, after the order's (credit design §2.4, §6): what
   * is spendable now against what the pass and the voucher leave. So two parallel checkouts on one balance, and a deposit,
   * cannot both pass. Refused rather than adjusted: 409 CREDIT_CHANGED [drawMinor].
   */
  private async creditDraw(
    caller: Caller,
    activityId: string,
    body: OrderChoices,
    remainderMinor: number,
    now: Date,
  ): Promise<number> {
    if (body.credit === undefined) return 0
    const tx = this.txHost.tx
    await this.credit.lock(tx, caller.profile.id)
    const offer = await this.checkout.creditOnOffer(tx, { profileId: caller.profile.id, activityId, now })
    const drawMinor = Math.min(offer?.spendableMinor ?? 0, remainderMinor)
    if (drawMinor !== body.credit.expectedMinor)
      throw conflict(ErrorCodeEnum.CREDIT_CHANGED, 'What credit can pay has changed since it was shown.', [
        String(drawMinor),
      ])
    return drawMinor
  }

  /** The caller's own order (404 otherwise), locked, with no payment on its way (plan P5). */
  private async assertNoPaymentInFlight(caller: Caller, orderId: string): Promise<void> {
    await this.ownOrder(caller, orderId)
    await this.lockOrder(orderId)
    await this.orders.assertNoLivePayment(this.txHost.tx, orderId)
  }

  /**
   * The cards of a confirmation, recomputed in its transaction at the coverage as it is now (benefit-cards design §5.3):
   * another remainder than the customer saw is 409 BENEFIT_COVERAGE_CHANGED [remainderMinor]. null without cards.
   */
  private async coverageConfirmed(
    activityId: string,
    priced: readonly PricedBooking[],
    body: OrderChoices,
  ): Promise<OrderCoverage | null> {
    if (body.benefitCards === undefined) return null
    const coverage = await this.benefitCards.coverageToDeclare(this.txHost.tx, {
      activityId,
      providerId: body.benefitCards.providerId,
      cards: body.benefitCards.cards,
      courts: buildCoverageCourts(
        priced.map(({ row, quote }) => ({
          bookingId: row.id,
          resourceId: row.resource.id,
          minutes: minutesOf(row),
          quote,
        })),
      ),
    })
    if (coverage.remainderMinor !== body.benefitCards.expectedRemainderMinor)
      throw conflict(ErrorCodeEnum.BENEFIT_COVERAGE_CHANGED, 'What the cards cover has changed since it was shown.', [
        String(coverage.remainderMinor),
      ])
    return coverage
  }

  /**
   * Confirmation's writes: the draft becomes the confirmed quotes (lines per booking, one charge part), then each
   * booking leaves `held` with the version it was read at. Any step refuses (BOOKING_NOT_HELD / P2025) when another
   * writer got there first.
   */
  private async freeze(
    orderId: string,
    rows: readonly OrderBooking[],
    { priced, coverage }: { priced: readonly PricedBooking[]; coverage: OrderCoverage | null },
    part: DuePartDraft,
    remainder: RemainderMethodEnum,
    updatedBy: string,
    now: Date,
  ): Promise<void> {
    const tx = this.txHost.tx
    await this.orders.replaceDraft(tx, orderId, {
      lines: priced.flatMap(({ row, quote }) => linesFromQuote(quote, row.id)),
      part,
      updatedBy,
      now,
    })
    for (const { row, quote } of priced) {
      const version = rows.find((booking) => booking.id === row.id)?.version ?? -1
      await tx.booking.update({
        where: { id: row.id, version, status: BookingStatus.held },
        data: {
          status: BookingStatus.confirmed_unpaid,
          // Paid whole from credit is not paying later, unless cards stand behind the court.
          payLater:
            remainder === RemainderMethodEnum.PAY_LATER ||
            (coverage?.courts.find((court) => court.bookingId === row.id)?.cards ?? 0) > 0,
          holdExpiresAt: null,
          originalHoldExpiresAt: null,
          version: { increment: 1 },
          pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
          updatedBy,
        },
        select: { id: true },
      })
    }
  }

  /** The bookings of the caller's own order while every one of them is held, else 409 with the reason. */
  private async heldOrderBookings(
    caller: Caller,
    orderId: string,
    now: Date,
  ): Promise<{ first: OrderBooking; rows: OrderBooking[] }> {
    const rows = await this.ownOrder(caller, orderId)
    const [first] = rows
    if (!first || rows.some((row) => effectiveStatus(row, now) !== BookingStatus.held))
      throw await this.whyOrderNotHeld(rows, now)
    return { first, rows }
  }

  /** One quote per booking (display order) with its own add-ons, and its share of a code's rule. */
  private async quoteEach(
    caller: Caller,
    rows: readonly OrderBooking[],
    addOns: readonly { bookingId: string; addOnId: string; quantity: number }[],
    now: Date,
    rule: DiscountRuleFacts | null = null,
  ): Promise<PricedBooking[]> {
    const quotes = await quoteDiscounted(rows, rule, async (row, discount) => {
      const { quote } = await this.pricing.quote(
        {
          activityId: row.activityId,
          resourceId: row.resourceId,
          startsAt: row.startsAt,
          minutes: minutesOf(row),
          addOns: addOns
            .filter((addOn) => addOn.bookingId.toLowerCase() === row.id)
            .map(({ addOnId, quantity }) => ({ addOnId, quantity })),
          customerProfileId: caller.profile.id,
          onlineOnly: true,
          discount,
        },
        now,
      )
      return quote
    })
    return rows.map((row, i) => {
      const quote = quotes[i]
      if (!quote) throw new Error('Every booking of an order has its quote.')
      return { row, quote }
    })
  }

  /**
   * Why an order cannot be confirmed (design §18.4), read as it is now (also after a lost race): any booking whose hold
   * ran out makes it HOLD_EXPIRED; otherwise (released, confirmed) BOOKING_NOT_HELD.
   */
  private async whyOrderNotHeld(rows: readonly { id: string }[], now: Date): Promise<AppException> {
    const reasons: AppException[] = []
    for (const row of rows) reasons.push(await this.whyNotHeld(row.id, now))
    return reasons.find((reason) => reason.code === ErrorCodeEnum.HOLD_EXPIRED) ?? notHeld()
  }

  /**
   * Why one booking is not held (design §5.2), read as it is now: a hold whose time ran out is HOLD_EXPIRED whether or
   * not the sweep already wrote it `expired`; a released hold or a confirmed booking is BOOKING_NOT_HELD.
   */
  private async whyNotHeld(bookingId: string, now: Date): Promise<AppException> {
    const row = await this.txHost.tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: {
        status: true,
        holdExpiresAt: true,
        originalHoldExpiresAt: true,
        events: {
          where: { toStatus: BookingStatus.expired },
          select: { kind: true },
          orderBy: { id: 'desc' },
          take: 1,
        },
      },
    })
    if (row.status === BookingStatus.held)
      return effectiveStatus(row, now) === BookingStatus.expired && row.originalHoldExpiresAt === null
        ? holdExpired()
        : notHeld()
    if (row.status !== BookingStatus.expired) return notHeld()
    return row.events[0]?.kind === BookingEventKind.hold_released ? notHeld() : holdExpired()
  }

  /**
   * `DELETE /bookings/orders/:orderId/hold`: every held (or stale) booking of the order ends `hold_released` and the
   * order is cancelled with the last; idempotent once every booking expired; any booking confirmed → 409
   * BOOKING_NOT_HELD, and nothing is released.
   */
  @Transactional()
  async release(orderId: string): Promise<void> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.requireCaller()
    await this.assertNoPaymentInFlight(caller, orderId)
    const rows = await this.ownOrder(caller, orderId)
    if (rows.some((row) => row.status !== BookingStatus.held && row.status !== BookingStatus.expired)) throw notHeld()
    for (const row of rows.filter((booking) => booking.status === BookingStatus.held)) {
      if (await this.holds.endHold(tx, row.id, row.version, this.released(caller), now)) continue
      // Another writer got there first: a sweep (expired, fine) or a confirmation (409; the release rolls back).
      const current = await tx.booking.findUniqueOrThrow({ where: { id: row.id }, select: { status: true } })
      if (current.status !== BookingStatus.expired) throw notHeld()
    }
  }

  /**
   * `POST /bookings/orders/:orderId/hold/deferred-release`, sent as the page goes away: the live holds of the order end
   * `DEFERRED_RELEASE_MS` from now (or at their own expiry, if sooner) unless the page reads the order again. The stale
   * hold logic does the rest. Repeating it changes nothing, so the delay cannot be pushed back. The version stays: this
   * is no change of state, and a confirmation in flight still wins.
   */
  @Transactional()
  async deferRelease(orderId: string): Promise<void> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.requireCaller()
    const rows = await this.ownOrder(caller, orderId)
    if (rows.some((row) => row.status !== BookingStatus.held && row.status !== BookingStatus.expired)) throw notHeld()
    const latest = now.getTime() + DEFERRED_RELEASE_MS
    await this.lockOrder(orderId)
    await this.orders.assertNoLivePayment(tx, orderId)
    for (const { id, holdExpiresAt } of rows) {
      if (holdExpiresAt === null) continue
      await tx.booking.updateMany({
        where: { id, status: BookingStatus.held, originalHoldExpiresAt: null, holdExpiresAt: { gt: now } },
        data: {
          holdExpiresAt: new Date(Math.min(holdExpiresAt.getTime(), latest)),
          originalHoldExpiresAt: holdExpiresAt,
          updatedBy: caller.accountId,
        },
      })
    }
  }

  /**
   * Takes back a deferred release (see `deferRelease`). A hold that became stale meanwhile stays gone: another customer
   * may hold the time by now. When such a one ended it first, the update matches nothing and the read answers 409.
   */
  private async pageIsBack(
    orderId: string,
    held: { first: OrderBooking; rows: OrderBooking[] },
    updatedBy: string,
    now: Date,
  ): Promise<{ first: OrderBooking; rows: OrderBooking[] }> {
    if (held.rows.every((row) => row.originalHoldExpiresAt === null)) return held
    await this.lockOrder(orderId)
    for (const { id, originalHoldExpiresAt } of held.rows) {
      if (originalHoldExpiresAt === null) continue
      const { count } = await this.txHost.tx.booking.updateMany({
        where: { id, status: BookingStatus.held, holdExpiresAt: { gt: now } },
        data: { holdExpiresAt: originalHoldExpiresAt, originalHoldExpiresAt: null, updatedBy },
      })
      if (count === 0) throw await this.whyOrderNotHeld(held.rows, now)
    }
    const rows = held.rows.map((row) => ({
      ...row,
      holdExpiresAt: row.originalHoldExpiresAt ?? row.holdExpiresAt,
      originalHoldExpiresAt: null,
    }))
    return { first: rows[0] ?? held.first, rows }
  }

  /** The order row first, as a hold's end takes it, so the courts of one order are never locked in opposite orders. */
  private async lockOrder(orderId: string): Promise<void> {
    await this.txHost.tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`
  }

  private released(caller: Caller): HoldEnd {
    return {
      kind: BookingEventKind.hold_released,
      actorKind: ActorKind.customer,
      actorAccountId: caller.accountId,
      emailBooker: false,
      watchTimezone: null,
      staleOnly: false,
    }
  }

  /**
   * Design §18.4 step 5 (supersedes §5.2 step 6): the caller's live held bookings plus the new courts stay within the
   * court limit of the date of play; a new hold never ends another. A hold whose time ran out does not count.
   */
  private async assertCourtsLeft(caller: Caller, courts: number, startsAt: Date, now: Date): Promise<void> {
    const tx = this.txHost.tx
    const date = localPartsOf(startsAt, this.centre().timezone).date
    const limit = await this.checkout.courtLimit(tx, { profileId: caller.profile.id, date, now })
    const live = await tx.booking.count({
      where: { bookerProfileId: caller.profile.id, status: BookingStatus.held, holdExpiresAt: { gt: now } },
    })
    if (live + courts > limit)
      throw conflict(
        ErrorCodeEnum.HOLD_LIMIT_REACHED,
        `You can hold at most ${String(limit)} courts at once; book or release the others first.`,
        [String(limit)],
      )
  }

  /**
   * Design §18.4 steps 2–3, per court (owner 2026-10-30: each court has its own time): the activity live; every court
   * live and serving it (in request order); each length offered and each start on the slot grid from local midnight;
   * every court on one local date (the order's date of play: pay later, prices and the court limit are decided for it,
   * else 400 VALIDATION_FAILED); every window inside its court's customer-bookable time (one `resolve`), else 409
   * SLOT_UNAVAILABLE naming those courts. Returns the windows in court display order (sort order, then id).
   */
  private async assertBookable(
    activityId: string,
    requested: readonly HoldWindow[],
    profileId: string,
    now: Date,
  ): Promise<HoldWindow[]> {
    const tx = this.txHost.tx
    await shareCatalogueRows(
      tx,
      activityId,
      requested.map((court) => court.resourceId),
    )
    const activity = await tx.activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { id: true, slotMinutes: true, offeredMinutes: true, archivedAt: true },
    })
    if (activity.archivedAt) throw archived('The activity is archived.')
    const courts: (HoldWindow & { id: string; sortOrder: number })[] = []
    for (const court of requested) {
      const resource = await tx.resource.findUniqueOrThrow({
        where: { id: court.resourceId },
        select: {
          id: true,
          sortOrder: true,
          archivedAt: true,
          activities: { where: { deletedAt: null }, select: { activityId: true } },
        },
      })
      if (resource.archivedAt) throw archived('The resource is archived.')
      if (!resource.activities.some((link) => link.activityId === activity.id))
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCodeEnum.RESOURCE_NOT_FOR_ACTIVITY,
          'The resource does not serve this activity.',
        )
      courts.push({ ...court, id: resource.id, sortOrder: resource.sortOrder })
    }
    const timezone = this.centre().timezone
    for (const court of requested) {
      if (!activity.offeredMinutes.includes(court.minutes))
        throw invalidLength('The length is not one this activity offers online.')
      const start = localPartsOf(court.startsAt, timezone)
      if (court.startsAt.getTime() % MINUTE_MS !== 0 || start.minute % activity.slotMinutes !== 0)
        throw invalidLength(`The start must be on the activity's ${String(activity.slotMinutes)}-minute grid.`)
    }
    if (new Set(requested.map((court) => localPartsOf(court.startsAt, timezone).date)).size > 1)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.VALIDATION_FAILED,
        'Every court of one order is booked on the same day.',
      )
    await this.assertWindowsBookable(activity.id, requested, profileId, now)
    return courts.sort(byDisplayOrder).map(({ resourceId, startsAt, endsAt, minutes }) => ({
      resourceId,
      startsAt,
      endsAt,
      minutes,
    }))
  }

  /**
   * Every court's window inside its customer-bookable time on its local date (one `resolve` over the windows' dates),
   * else 409 SLOT_UNAVAILABLE naming those courts in the given order: the hold checks it, and the confirmation again (a
   * closure or new hours may have landed on a held court meanwhile; the hold reserves the time, not its bookability).
   * The resolve cuts at this customer's last date: the activity's horizon, or later with a membership (MEM-1).
   */
  private async assertWindowsBookable(
    activityId: string,
    windows: readonly { resourceId: string; startsAt: Date; endsAt: Date }[],
    profileId: string,
    now: Date,
  ): Promise<void> {
    const tx = this.txHost.tx
    const timezone = this.centre().timezone
    const today = todayIn(timezone, now)
    const { horizonDays } = await tx.activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { horizonDays: true },
    })
    const memberships = await this.holdings.membershipHorizons(tx, profileId, today)
    const dates = windows.map((window) => localPartsOf(window.startsAt, timezone).date).sort()
    const days = await this.availability.resolve(tx, {
      from: dates[0] ?? '',
      to: dates[dates.length - 1] ?? '',
      activityId,
      resourceIds: [...new Set(windows.map((window) => window.resourceId))],
      audience: AvailabilityAudienceEnum.CUSTOMER,
      now,
      withinHorizon: (date) => withinHorizon(date, today, horizonDays, memberships),
    })
    const unavailable = windows
      .filter((window) => {
        const date = localPartsOf(window.startsAt, timezone).date
        const bookable = days.find((day) => day.resourceId === window.resourceId && day.date === date)?.bookable ?? []
        return !bookable.some((range) => range.startsAt <= window.startsAt && window.endsAt <= range.endsAt)
      })
      .map((window) => window.resourceId)
    if (unavailable.length > 0)
      throw conflict(ErrorCodeEnum.SLOT_UNAVAILABLE, 'This time cannot be booked online.', unavailable)
  }

  private passContextOf(profile: CallerProfile, activityId: string, startsAt: Date, now: Date) {
    return { profileId: profile.id, activityId, date: localPartsOf(startsAt, this.centre().timezone).date, now }
  }

  private checkoutOf(
    profile: CallerProfile,
    activityId: string,
    startsAt: Date,
    courtMinutes: readonly number[],
    now: Date,
  ): Promise<CheckoutOptions> {
    const date = localPartsOf(startsAt, this.centre().timezone).date
    return this.checkout.options(this.txHost.tx, { profileId: profile.id, activityId, date, now, courtMinutes })
  }

  /** The centre's terms version when the caller's latest terms consent is older; null when none is needed. */
  /** The bookings of the caller's own order, in court display order; another customer's, foreign or unknown → 404. */
  private async ownOrder(caller: Caller, orderId: string): Promise<OrderBooking[]> {
    const rows = await this.txHost.tx.booking.findMany({
      where: { orderId, bookerProfileId: caller.profile.id },
      select: ORDER_BOOKING_SELECT,
      orderBy: BY_COURT_DISPLAY_ORDER,
    })
    if (rows.length === 0) throw orderNotFound()
    return rows
  }

  /** The held order's answer: the courts, the order quote, the add-ons on offer, the terms to accept. */
  private async heldOrder(
    orderId: string,
    priced: readonly PricedBooking[],
    ctx: {
      caller: Caller
      checkout: CheckoutOptions
      activityId: string
      holdExpiresAt: Date
      pendingPayment: PendingPaymentDto | null
      now: Date
    },
  ): Promise<HeldOrderDto> {
    const addOns = await this.txHost.tx.addOn.findMany({
      where: { activityId: ctx.activityId, onlineEnabled: true, archivedAt: null, deletedAt: null },
      select: { id: true, name: true, unit: true, priceMinor: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    return this.mapper.mapHeldOrderToDto(
      orderId,
      priced.map(({ row }) => row),
      {
        timezone: this.centre().timezone,
        holdExpiresAt: ctx.holdExpiresAt,
        quotes: priced.map(({ quote }) => quote),
        checkout: ctx.checkout,
        addOns,
        termsVersion: await this.consents.termsToAccept(ctx.caller.profile.id),
        serverNow: ctx.now,
        pendingPayment: ctx.pendingPayment,
      },
    )
  }

  private selfPersonId(profile: CallerProfile): string {
    const self = profile.people[0]
    // A profile without its self person cannot book until it is completed (onboarding), never a 500.
    if (!self) throw profileNotFound()
    return self.id
  }

  /** The caller's account and profile at this centre; null without either (onboarding not done). */
  private async findCaller(): Promise<Caller | null> {
    const tx = this.txHost.tx
    const account = await tx.userAccount.findUnique({
      where: { keycloakSubject: this.actors.get().subject },
      select: { id: true },
    })
    if (!account) return null
    const profile = await tx.customerProfile.findFirst({ where: { userAccountId: account.id }, select: PROFILE_SELECT })
    return profile ? { accountId: account.id, profile } : null
  }

  /** Customer actions always act for the caller's own profile; none → 409 PROFILE_NOT_FOUND (the web onboards). */
  private async requireCaller(): Promise<Caller> {
    const caller = await this.findCaller()
    if (!caller) throw profileNotFound()
    return caller
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A booking route ran without a resolved centre.')
    return centre
  }
}
