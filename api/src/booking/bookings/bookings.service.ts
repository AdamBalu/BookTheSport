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
  ConsentSource,
  DuePartPurpose,
  Language,
  NotificationKind,
  PersonRelation,
  Prisma,
} from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum } from '../../catalogue/availability/availability.types'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ConsentService } from '../../customer/consent.service'
import type { Quote } from '../../pricing/engine/pricing.types'
import { PricingQuoteService } from '../../pricing/quotes/pricing-quote.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { DuePartDraft, linesFromQuote, OrdersService } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { MAX_LIVE_HOLDS } from '../config'
import { MyBookingDto } from '../me/my-bookings.dto'
import { MY_BOOKING_SELECT, MyBookingsMapper } from '../me/my-bookings.mapper'
import { outboxRow } from '../outbox/outbox'
import { rethrowBookingOverlap, slotTaken } from './booking-overlap'
import { effectiveStatus, INACTIVE_STATUSES } from './booking-status'
import { ConfirmBookingDto, CreateHoldDto, HeldBookingDto } from './bookings.dto'
import { BOOKING_WHEN_SELECT, BookingsMapper } from './bookings.mapper'
import { BookingCheckoutService, CheckoutOptions } from './checkout.service'
import { BookingEligibilityService } from './eligibility.service'
import { HoldEnd, HoldExpiryService } from './hold-expiry.service'

const MINUTE_MS = 60_000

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
const holdExpired = () =>
  conflict(ErrorCodeEnum.HOLD_EXPIRED, 'The time held for this booking ran out; choose the time again.')

/**
 * How many live holds the profile may have at once (owner 2026-10-30). The constant for now; the centre default with
 * its customer-group override replaces it here, without touching `hold()`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the signature of the setting it becomes (read in tx, by profile)
const holdLimitFor = (_tx: TenantTx, _profileId: string): Promise<number> => Promise.resolve(MAX_LIVE_HOLDS)

/**
 * A confirmation that lost a race: the version-checked update matched nothing (P2025, never the global 404) or the
 * draft was no longer a live hold when it was replaced (`replaceDraft`'s BOOKING_NOT_HELD). Anything else is not one.
 */
const isLostRace = (error: unknown): boolean =>
  (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') ||
  (error instanceof AppException && error.code === ErrorCodeEnum.BOOKING_NOT_HELD)

/**
 * Holds, confirmation and release (design §5.2; BKG-2, BKG-4, XC-7, XC-12, PRC-7). Everything runs
 * in the request's tenant transaction. The exclusion constraint `booking_no_overlap` is the overlap guarantee; the
 * pre-check is a courtesy. A hold is a draft order (ERD Choice 44): its lines and due part are replaced while it is
 * held and frozen at confirmation, which re-quotes and compares the fingerprint the customer saw.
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
    private readonly holds: HoldExpiryService,
    private readonly consents: ConsentService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly mapper: BookingsMapper,
    private readonly myBookingsMapper: MyBookingsMapper,
  ) {}

  /** `POST /bookings` (design §5.2 steps 1–10). */
  @Transactional()
  async hold(body: CreateHoldDto): Promise<HeldBookingDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const centre = this.centre()
    const caller = await this.requireCaller()
    // At most holdLimitFor live holds per customer (owner 2026-10-30): holds of one profile run one at a time, so a
    // parallel hold waits here and then counts the ones before it instead of both passing the cap. Row lock, released
    // at commit.
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${caller.profile.id}::uuid FOR UPDATE`
    await this.eligibility.assertCanBook(tx, caller.profile.id, now)
    const startsAt = new Date(body.startsAt)
    const endsAt = new Date(startsAt.getTime() + body.minutes * MINUTE_MS)
    const window = { resourceId: body.resourceId, startsAt, endsAt }
    await this.assertBookable(body, window, now)

    const checkout = await this.checkoutOf(caller.profile, body.activityId, startsAt, now)
    if (checkout.remainderMethods.length === 0)
      throw conflict(
        ErrorCodeEnum.ONLINE_PAYMENT_UNAVAILABLE,
        'This booking must be paid in advance, and online payment is not available yet; book at the reception.',
      )

    await this.holds.expireStale(tx, window, now)
    await this.assertHoldsLeft(caller, now)
    const taken = await tx.booking.count({
      where: {
        resourceId: body.resourceId,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        status: { notIn: [...INACTIVE_STATUSES] },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
      },
    })
    if (taken > 0) throw slotTaken()

    const { quote } = await this.pricing.quote(
      {
        ...window,
        activityId: body.activityId,
        minutes: body.minutes,
        addOns: [],
        customerProfileId: caller.profile.id,
        onlineOnly: true,
      },
      now,
    )
    const settings = await tx.centreSettings.findFirstOrThrow({ select: { holdMinutes: true } })
    const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null }, select: { id: true } })
    const holdExpiresAt = new Date(now.getTime() + settings.holdMinutes * MINUTE_MS)
    const part = { purpose: DuePartPurpose.charge, amountMinor: quote.totalMinor, dueAt: holdExpiresAt }
    const updatedBy = caller.accountId
    const order = await this.orders.createDraft(tx, {
      centreId: centre.id,
      payerProfileId: caller.profile.id,
      currency: centre.currency,
      createdByStaffId: null,
      part,
      updatedBy,
    })
    const booking = await tx.booking
      .create({
        data: {
          centreId: centre.id,
          resourceId: body.resourceId,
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
      .catch(rethrowBookingOverlap)
    await this.orders.replaceDraft(tx, order.id, { lines: linesFromQuote(quote, booking.id), part, updatedBy, now })
    await tx.bookingParticipant.create({
      data: { centreId: centre.id, bookingId: booking.id, personId: this.selfPersonId(caller.profile), updatedBy },
    })
    await tx.bookingEvent.create({
      data: {
        centreId: centre.id,
        bookingId: booking.id,
        kind: BookingEventKind.created,
        toStatus: BookingStatus.held,
        actorKind: ActorKind.customer,
        actorAccountId: caller.accountId,
      },
    })
    const addOns = await tx.addOn.findMany({
      where: { activityId: body.activityId, onlineEnabled: true, archivedAt: null, deletedAt: null },
      select: { id: true, name: true, unit: true, priceMinor: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    return this.mapper.mapHeldToDto(booking, {
      timezone: centre.timezone,
      holdExpiresAt,
      quote,
      checkout,
      addOns,
      termsVersion: await this.termsToAccept(caller.profile.id),
      serverNow: now,
    })
  }

  /** `POST /bookings/:bookingId/confirm` (design §5.2). */
  @Transactional()
  async confirm(bookingId: string, body: ConfirmBookingDto): Promise<MyBookingDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.requireCaller()
    const booking = await this.ownBooking(caller, bookingId)
    if (effectiveStatus(booking, now) !== BookingStatus.held) throw await this.whyNotHeld(booking.id, now)
    await this.eligibility.assertCanBook(tx, caller.profile.id, now)
    const checkout = await this.checkoutOf(caller.profile, booking.activityId, booking.startsAt, now)
    if (!checkout.remainderMethods.includes(body.remainder))
      throw conflict(ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, 'This payment method is not available for this booking.')
    await this.acceptTerms(caller.profile, body.acceptTermsVersion)

    const minutes = Math.round((booking.endsAt.getTime() - booking.startsAt.getTime()) / MINUTE_MS)
    const { quote } = await this.pricing.quote(
      {
        activityId: booking.activityId,
        resourceId: booking.resourceId,
        startsAt: booking.startsAt,
        minutes,
        addOns: body.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })),
        customerProfileId: caller.profile.id,
        onlineOnly: true,
      },
      now,
    )
    if (quote.fingerprint !== body.expectedFingerprint)
      throw conflict(ErrorCodeEnum.PRICE_CHANGED, 'The price has changed since it was shown.', [
        String(quote.totalMinor),
        quote.fingerprint,
      ])

    const updatedBy = caller.accountId
    const part = { purpose: DuePartPurpose.charge, amountMinor: quote.totalMinor, dueAt: booking.endsAt }
    // The version check makes the draft replacement safe: a concurrent confirmation, release or sweep that won changed
    // the version, the update matches nothing, and the whole transaction rolls back with the reason it lost (409).
    await this.freeze(booking, quote, part, updatedBy, now).catch(async (err: unknown) => {
      if (isLostRace(err)) throw await this.whyNotHeld(booking.id, now)
      throw err
    })
    await tx.bookingEvent.create({
      data: {
        centreId: caller.profile.centreId,
        bookingId: booking.id,
        kind: BookingEventKind.status_changed,
        fromStatus: BookingStatus.held,
        toStatus: BookingStatus.confirmed_unpaid,
        actorKind: ActorKind.customer,
        actorAccountId: caller.accountId,
      },
    })
    await tx.notificationOutbox.createMany({
      data: [this.confirmedRow(caller.profile, booking.id, now)],
      skipDuplicates: true,
    })
    await this.settlement.bookingConfirmed(tx, { orderId: booking.orderId, totalMinor: quote.totalMinor })
    return this.myBooking(booking.id, now)
  }

  /**
   * Confirmation's writes: the draft becomes the confirmed quote, then the booking leaves `held` with the version it
   * was read at. Either step refuses (BOOKING_NOT_HELD / P2025) when another writer got there first.
   */
  private async freeze(
    booking: { id: string; orderId: string; version: number },
    quote: Quote,
    part: DuePartDraft,
    updatedBy: string,
    now: Date,
  ): Promise<void> {
    const tx = this.txHost.tx
    await this.orders.replaceDraft(tx, booking.orderId, {
      lines: linesFromQuote(quote, booking.id),
      part,
      updatedBy,
      now,
    })
    await tx.booking.update({
      where: { id: booking.id, version: booking.version, status: BookingStatus.held },
      data: {
        status: BookingStatus.confirmed_unpaid,
        payLater: true,
        holdExpiresAt: null,
        version: { increment: 1 },
        pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
        updatedBy,
      },
      select: { id: true },
    })
  }

  /**
   * Why a booking cannot be confirmed (design §5.2), read as it is now (also after a lost race): a hold whose time ran
   * out is HOLD_EXPIRED whether or not the sweep already wrote it `expired`; a released hold or a confirmed booking is
   * BOOKING_NOT_HELD.
   */
  private async whyNotHeld(bookingId: string, now: Date): Promise<AppException> {
    const row = await this.txHost.tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: {
        status: true,
        holdExpiresAt: true,
        events: {
          where: { toStatus: BookingStatus.expired },
          select: { kind: true },
          orderBy: { id: 'desc' },
          take: 1,
        },
      },
    })
    if (row.status === BookingStatus.held)
      return effectiveStatus(row, now) === BookingStatus.expired ? holdExpired() : notHeld()
    if (row.status !== BookingStatus.expired) return notHeld()
    return row.events[0]?.kind === BookingEventKind.hold_released ? notHeld() : holdExpired()
  }

  /** `DELETE /bookings/:bookingId/hold`: idempotent; a confirmed booking → 409 BOOKING_NOT_HELD. */
  @Transactional()
  async release(bookingId: string): Promise<void> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.requireCaller()
    const booking = await this.ownBooking(caller, bookingId)
    if (booking.status === BookingStatus.expired) return
    if (booking.status !== BookingStatus.held) throw notHeld()
    if (await this.holds.endHold(tx, booking.id, booking.version, this.released(caller), now)) return
    // Another writer got there first: a sweep (expired, fine) or a confirmation (409).
    const current = await tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: { status: true } })
    if (current.status !== BookingStatus.expired) throw notHeld()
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
   * Owner 2026-10-30 (supersedes design §5.2 step 6): a customer may hold several courts at once, up to
   * `holdLimitFor`; a new hold never ends another. A hold whose time ran out does not count.
   */
  private async assertHoldsLeft(caller: Caller, now: Date): Promise<void> {
    const tx = this.txHost.tx
    const limit = await holdLimitFor(tx, caller.profile.id)
    const live = await tx.booking.count({
      where: { bookerProfileId: caller.profile.id, status: BookingStatus.held, holdExpiresAt: { gt: now } },
    })
    if (live >= limit)
      throw conflict(
        ErrorCodeEnum.HOLD_LIMIT_REACHED,
        'You already hold the most times at once; book or release one of them first.',
        [String(limit)],
      )
  }

  /**
   * Design §5.2 steps 2–3: the activity and resource live and linked, an offered length on the slot grid from local
   * midnight, and the window inside the resource's customer-bookable time on its local date (one `resolve`). A window
   * crossing local midnight is never inside one day's bookable time.
   */
  private async assertBookable(
    body: CreateHoldDto,
    window: { resourceId: string; startsAt: Date; endsAt: Date },
    now: Date,
  ): Promise<void> {
    const tx = this.txHost.tx
    const activity = await tx.activity.findUniqueOrThrow({
      where: { id: body.activityId },
      select: { id: true, slotMinutes: true, offeredMinutes: true, archivedAt: true },
    })
    if (activity.archivedAt) throw archived('The activity is archived.')
    const resource = await tx.resource.findUniqueOrThrow({
      where: { id: body.resourceId },
      select: { archivedAt: true, activities: { where: { deletedAt: null }, select: { activityId: true } } },
    })
    if (resource.archivedAt) throw archived('The resource is archived.')
    if (!resource.activities.some((link) => link.activityId === activity.id))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.RESOURCE_NOT_FOR_ACTIVITY,
        'The resource does not serve this activity.',
      )
    if (!activity.offeredMinutes.includes(body.minutes))
      throw invalidLength('The length is not one this activity offers online.')
    const start = localPartsOf(window.startsAt, this.centre().timezone)
    if (window.startsAt.getTime() % MINUTE_MS !== 0 || start.minute % activity.slotMinutes !== 0)
      throw invalidLength(`The start must be on the activity's ${String(activity.slotMinutes)}-minute grid.`)
    const days = await this.availability.resolve(tx, {
      from: start.date,
      to: start.date,
      activityId: activity.id,
      resourceIds: [body.resourceId],
      audience: AvailabilityAudienceEnum.CUSTOMER,
      now,
    })
    const bookable = days.find((day) => day.resourceId === body.resourceId)?.bookable ?? []
    if (!bookable.some((range) => range.startsAt <= window.startsAt && window.endsAt <= range.endsAt))
      throw conflict(ErrorCodeEnum.SLOT_UNAVAILABLE, 'This time cannot be booked online.')
  }

  private checkoutOf(profile: CallerProfile, activityId: string, startsAt: Date, now: Date): Promise<CheckoutOptions> {
    const date = localPartsOf(startsAt, this.centre().timezone).date
    return this.checkout.options(this.txHost.tx, { profileId: profile.id, activityId, date, now })
  }

  /** The centre's terms version when the caller's latest terms consent is older; null when none is needed. */
  private async termsToAccept(customerProfileId: string): Promise<number | null> {
    const site = await this.txHost.tx.centreSite.findFirst({ select: { termsVersion: true } })
    if (!site) return null
    const accepted = await this.consents.latestTermsVersion(customerProfileId)
    return accepted !== null && accepted >= site.termsVersion ? null : site.termsVersion
  }

  /** A newer terms version must be accepted at confirmation (409 TERMS_CONSENT_REQUIRED) and is then recorded. */
  private async acceptTerms(profile: CallerProfile, acceptTermsVersion: number | null): Promise<void> {
    const version = await this.termsToAccept(profile.id)
    if (version === null) return
    if (acceptTermsVersion !== version)
      throw conflict(ErrorCodeEnum.TERMS_CONSENT_REQUIRED, 'The centre has new terms to accept first.', [
        String(version),
      ])
    await this.consents.recordTerms(
      { centreId: profile.centreId, customerProfileId: profile.id },
      version,
      ConsentSource.checkout,
    )
  }

  /** The caller's own booking; another customer's, a foreign or an unknown id → 404 (XC-3). */
  private async ownBooking(caller: Caller, bookingId: string) {
    const booking = await this.txHost.tx.booking.findFirst({
      where: { id: bookingId, bookerProfileId: caller.profile.id },
      select: {
        id: true,
        orderId: true,
        activityId: true,
        resourceId: true,
        startsAt: true,
        endsAt: true,
        status: true,
        holdExpiresAt: true,
        version: true,
      },
    })
    if (!booking) throw bookingNotFound()
    return booking
  }

  private async myBooking(bookingId: string, now: Date): Promise<MyBookingDto> {
    const tx = this.txHost.tx
    const row = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: MY_BOOKING_SELECT })
    const settled = await this.settlement.settled(tx, [row.orderId])
    const emailQueued = await tx.notificationOutbox.count({
      where: { dedupeKey: `${NotificationKind.booking_confirmed}:${row.id}` },
    })
    return this.myBookingsMapper.mapMyBookingToDto(row, {
      timezone: this.centre().timezone,
      settledMinor: settled.get(row.orderId) ?? 0,
      feeOutstandingMinor: 0,
      emailQueued: emailQueued > 0,
      now,
    })
  }

  private confirmedRow(profile: { id: string; centreId: string; language: Language }, bookingId: string, now: Date) {
    return outboxRow({
      centreId: profile.centreId,
      recipientProfileId: profile.id,
      language: profile.language,
      kind: NotificationKind.booking_confirmed,
      dedupeIds: [bookingId],
      payload: { bookingId },
      sendAfter: now,
    })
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
