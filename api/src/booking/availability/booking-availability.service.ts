import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingOrigin, BookingWatch, Prisma } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum } from '../../catalogue/availability/availability.types'
import {
  addDays,
  datesBetween,
  daysBetween,
  fromLocalDate,
  instantAt,
  isInSeason,
  LocalDate,
  localPartsOf,
  todayIn,
} from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ownProfileId } from '../../customer/own-profile'
import { PricingQuoteService, UnpricedQuoteDto } from '../../pricing/quotes/pricing-quote.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CodeGate, GatedDiscount } from '../../products/codes/code-gate.service'
import { discountLabelOf } from '../../products/discounts/discount-inputs'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { blocksTime, INACTIVE_STATUSES } from '../bookings/booking-status'
import { BookingCheckoutService, withTenders } from '../bookings/checkout.service'
import { CheckoutTendersService } from '../bookings/checkout-tenders.service'
import { buildCoverageCourts } from '../bookings/coverage-courts'
import { quoteDiscounted } from '../bookings/discounted-quotes'
import { BookingEligibilityService } from '../bookings/eligibility.service'
import { nearestStartsOf, spaceOf } from './alternatives'
import {
  BookingActivityDto,
  BookingAddOnReqDto,
  BookingDayDto,
  BookingDayQuery,
  BookingDaysDto,
  BookingDaysQuery,
  BookingPriceAnswerDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  BookingSlotsDto,
  BookingSlotsQuery,
} from './booking-availability.dto'
import {
  BookingActivity,
  BookingAvailabilityMapper,
  DayCount,
  DayMe,
  ResolvedAlternatives,
} from './booking-availability.mapper'
import { effectiveLastDate, MembershipHorizon, withinHorizon } from './booking-horizon'
import { DayState, dayStateOf, freeStartsOf, FreeTimeDay, freeTimeOf } from './free-time'
import { slotGridOf } from './slot-grid'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** The catalogue's limit on live activities (design §4): the activities answer is bounded. */
const ACTIVITIES_MAX = 30
/** The resolver's window bound: the nearest free times look at most this many days ahead (design §5.1). */
const WINDOW_DAYS = 31
const HALF_WINDOW = Math.floor(WINDOW_DAYS / 2)
const DEFAULT_MINUTES = 60
const DAY_END_MINUTE = 1440

const ACTIVITY_SELECT = {
  id: true,
  name: true,
  sportPreset: true,
  sortOrder: true,
  archivedAt: true,
  slotMinutes: true,
  offeredMinutes: true,
  horizonDays: true,
  defaultPickMode: true,
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
  resources: {
    where: { resource: { archivedAt: null } },
    select: {
      resource: {
        select: {
          id: true,
          name: true,
          sortOrder: true,
          surface: true,
          surfaceName: true,
          indoor: true,
          floodlights: true,
          seasonStartMmdd: true,
          seasonEndMmdd: true,
        },
      },
    },
  },
} satisfies Prisma.ActivitySelect

type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof ACTIVITY_SELECT }>

/** The live courts in display order (the resolver's order: sort order, then id). */
function activityOf({
  resources,
  sortOrder: _sortOrder,
  archivedAt: _archivedAt,
  ...activity
}: ActivityRow): BookingActivity {
  const courts = resources
    .map(({ resource }) => resource)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(({ sortOrder: _order, ...resource }) => resource)
  return { ...activity, resources: courts }
}

/** The free count's length (architect's call 7) and the default length (60 when offered, else the shortest). */
const shortestOf = (activity: BookingActivity): number => Math.min(...activity.offeredMinutes)
const defaultOf = (activity: BookingActivity): number =>
  activity.offeredMinutes.includes(DEFAULT_MINUTES) ? DEFAULT_MINUTES : shortestOf(activity)

/** The tile's court count: the courts in season on `date`; all of them while the whole activity is out of season. */
const courtCountOn = (activity: BookingActivity, date: LocalDate): number => {
  const inSeason = activity.resources.filter((r) => isInSeason(date, r.seasonStartMmdd, r.seasonEndMmdd)).length
  return inSeason > 0 ? inSeason : activity.resources.length
}

interface Calendar {
  now: Date
  tz: string
  today: LocalDate
  /** The caller's profile here, or null: a guest, or signed in without one. */
  profileId: string | null
  /** What the caller's memberships add to every activity's horizon (passes design §2.3); none for a guest. */
  memberships: MembershipHorizon[]
}

/**
 * The customer's picker reads (customer-booking design §5.1, ADR draft E): one `AvailabilityService.resolve` (audience
 * `customer`) and one bookings query per window, turned into free time by the pure `free-time.ts`; slot prices through
 * `PricingQuoteService.priceSlots` for the caller's groups (the default group for guests). The routes are
 * `Access.optionalSignIn()`: the caller is `ActorContextStore.find()`, null for a guest. Reads only, in the request's
 * tenant transaction.
 */
@Injectable()
export class BookingAvailabilityService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
    private readonly pricing: PricingQuoteService,
    private readonly eligibility: BookingEligibilityService,
    private readonly checkout: BookingCheckoutService,
    private readonly tenders: CheckoutTendersService,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly holdings: HoldingsService,
    private readonly codes: CodeGate,
    private readonly mapper: BookingAvailabilityMapper,
  ) {}

  /** `GET /booking/activities`: live activities with a live court, by sort order, each with today's free count. */
  async getActivities(): Promise<BookingActivityDto[]> {
    const calendar = await this.calendar()
    const activities = await this.liveActivities(this.txHost.tx)
    const answers: BookingActivityDto[] = []
    for (const activity of activities) {
      const day = await this.oneDay(activity, calendar.today, calendar)
      answers.push(
        this.mapper.mapActivityToDto(activity, {
          defaultMinutes: defaultOf(activity),
          horizonDays: daysBetween(calendar.today, this.lastDateOf(activity, calendar)),
          today: this.countOf(day, activity, calendar),
          resourceCount: courtCountOn(activity, calendar.today),
        }),
      )
    }
    return answers
  }

  /** `GET /booking/days`: the state and free count of each date `from`…`to` (≤ 31 days). */
  async getDays(query: BookingDaysQuery): Promise<BookingDaysDto> {
    const calendar = await this.calendar()
    const activity = await this.activity(query.activityId)
    const days = await this.freeTime(activity, query.from, query.to, calendar)
    return this.mapper.mapDaysToDto(activity.id, {
      minutes: shortestOf(activity),
      days: days.map((day) => ({ date: day.date, ...this.countOf(day, activity, calendar) })),
    })
  }

  /** `GET /booking/day`: the calendar timeline with one-slot prices, the alternatives on a sold-out day, the caller. */
  async getDay(query: BookingDayQuery): Promise<BookingDayDto> {
    const calendar = await this.calendar()
    const activity = this.withSurface(await this.activity(query.activityId), query.surface)
    const day = await this.oneDay(activity, query.date, calendar)
    const { state } = this.countOf(day, activity, calendar)
    const { profileId } = calendar
    const prices = await this.pricing.priceSlots(
      {
        activityId: activity.id,
        date: day.date,
        resources: day.resources.map((resource) => ({
          id: resource.resourceId,
          slotStarts: day.slots.filter((_, i) => resource.kinds[i] === 'free').map((slot) => slot.startsAt),
        })),
        customerProfileId: profileId,
      },
      calendar.now,
    )
    return this.mapper.mapDayToDto(day, {
      activity,
      state,
      nowMinute: day.date === calendar.today ? localPartsOf(calendar.now, calendar.tz).minute : null,
      prices,
      alternatives: await this.alternatives(activity, day, state, profileId, calendar),
      me: await this.me(profileId, activity.id, day.date, calendar),
      courtLimit: await this.courtLimit(profileId, day.date, calendar),
    })
  }

  /** `GET /booking/slots`: the chip grid for one offered length. */
  async getSlots(query: BookingSlotsQuery): Promise<BookingSlotsDto> {
    const calendar = await this.calendar()
    const activity = this.withSurface(await this.activity(query.activityId), query.surface)
    if (!activity.offeredMinutes.includes(query.minutes))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.INVALID_BOOKING_LENGTHS,
        `The length must be one of the activity's offered lengths (${activity.offeredMinutes.join(', ')} minutes).`,
      )
    const day = await this.oneDay(activity, query.date, calendar)
    const { state } = this.countOf(day, activity, calendar)
    const { profileId } = calendar
    return this.mapper.mapSlotsToDto(day, {
      activity,
      state,
      minutes: query.minutes,
      rows: slotGridOf(day, query.minutes, calendar.now),
      alternatives: await this.alternatives(activity, day, state, profileId, calendar),
      me: await this.me(profileId, activity.id, day.date, calendar),
      courtLimit: await this.courtLimit(profileId, day.date, calendar),
    })
  }

  /**
   * `POST /booking/price`: one quote per court for the caller's groups with online add-ons only (a time without a price
   * is the answer, pricing's other errors pass through; availability is not checked), the courts in display order, what
   * the caller can finish it with (BKG-5, design §7.2, §18.3), what the asked cards would cover (benefit-cards design
   * §2.4; a guest gets none) and what a code takes off (passes design §2.5; a guest's is a 401).
   */
  getPrice(body: BookingPriceRequestDto, ip: string): Promise<BookingPriceAnswerDto | UnpricedQuoteDto> {
    return this.pricing.orUnpriced(async () => Object.assign(await this.priceOf(body, ip), { priced: true as const }))
  }

  private async priceOf(body: BookingPriceRequestDto, ip: string): Promise<BookingPriceDto> {
    const calendar = await this.calendar()
    const { profileId } = calendar
    if (profileId === null && (body.passId !== undefined || body.voucherCode !== undefined)) throw this.noProfile()
    const gated = await this.discountOf(body, profileId, ip, calendar)
    const startsAt = new Date(body.startsAt)
    // Each court at its own time, or the top-level one (owner 2026-10-30).
    const requested = (
      body.courts ?? (body.resourceId === undefined ? [] : [{ resourceId: body.resourceId, addOns: body.addOns ?? [] }])
    ).map((court: { resourceId: string; addOns: BookingAddOnReqDto[]; startsAt?: string; minutes?: number }) => ({
      ...court,
      startsAt: court.startsAt === undefined ? startsAt : new Date(court.startsAt),
      minutes: court.minutes ?? body.minutes,
    }))
    const order = await this.txHost.tx.resource.findMany({
      where: { id: { in: requested.map((court) => court.resourceId) } },
      select: { id: true, sortOrder: true },
    })
    const rank = (id: string) => order.find((resource) => resource.id === id)?.sortOrder ?? Number.MAX_SAFE_INTEGER
    const courts = [...requested].sort(
      (a, b) =>
        rank(a.resourceId) - rank(b.resourceId) ||
        (a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0),
    )
    const priced = await quoteDiscounted(courts, gated?.rule ?? null, async (court, courtDiscount) => {
      const { quote } = await this.pricing.quote(
        {
          activityId: body.activityId,
          resourceId: court.resourceId,
          startsAt: court.startsAt,
          minutes: court.minutes,
          addOns: court.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })),
          customerProfileId: profileId,
          onlineOnly: true,
          discount: courtDiscount,
        },
        calendar.now,
      )
      return quote
    })
    const quotes = courts.map((court, i) => {
      const quote = priced[i]
      if (!quote) throw new Error('Every court of a price check has its quote.')
      return { resourceId: court.resourceId, startsAt: court.startsAt, minutes: court.minutes, quote }
    })
    const discount = gated === null ? null : { label: discountLabelOf(gated.rule) }
    if (profileId === null)
      return this.mapper.mapPriceToDto(quotes, { checkout: null, benefit: null, discount, tenders: null })
    const tx = this.txHost.tx
    const date = localPartsOf(startsAt, calendar.tz).date
    const passes = { profileId, activityId: body.activityId, date, now: calendar.now }
    const checkout = await this.checkout.options(tx, {
      ...passes,
      courtMinutes: quotes.map((court) => court.minutes),
    })
    const benefit =
      body.benefitCards === undefined
        ? null
        : await this.benefitCards.coverageOfOrder(tx, {
            activityId: body.activityId,
            providerId: body.benefitCards.providerId,
            cards: body.benefitCards.cards,
            courts: buildCoverageCourts(quotes.map((court) => ({ ...court, bookingId: null }))),
          })
    const tenderQuotes = quotes.map(({ resourceId, minutes, quote }) => ({
      key: resourceId,
      minutes,
      quote,
      cardsMinor: benefit?.courts.find((court) => court.resourceId === resourceId)?.coveredMinor ?? 0,
    }))
    const tenders = await this.tenders.plan(tx, {
      ...passes,
      ip,
      voucherAccepted: checkout.voucherAccepted,
      courts: tenderQuotes,
      discounted: gated !== null,
      cards: benefit !== null,
      passId: body.passId,
      voucherCode: body.voucherCode,
    })
    return this.mapper.mapPriceToDto(quotes, {
      checkout: await this.tenders.withOffers(
        tx,
        withTenders(checkout, tenders.remainderMinor, {
          cards: benefit !== null,
          tender: tenders.pass !== null || tenders.voucher !== null,
          discount: gated !== null,
        }),
        passes,
        tenderQuotes,
      ),
      benefit,
      discount,
      tenders,
    })
  }

  /** A guest cannot try a code or a pass (no one to count it against); a caller with no profile here holds none. */
  private noProfile(): AppException {
    if (!this.actors.find())
      return new AppException(HttpStatus.UNAUTHORIZED, ErrorCodeEnum.UNAUTHORIZED, 'Sign in to use a code.')
    return new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.PROFILE_NOT_FOUND,
      'You have no profile at this centre yet.',
    )
  }

  /** The code through the gate, for a signed-in caller; a guest cannot try one (no one to count it against). */
  private async discountOf(
    body: BookingPriceRequestDto,
    profileId: string | null,
    ip: string,
    calendar: Calendar,
  ): Promise<GatedDiscount | null> {
    if (body.discountCode === undefined) return null
    if (!this.actors.find())
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCodeEnum.UNAUTHORIZED, 'Sign in to use a code.')
    return this.codes.discountFor(this.txHost.tx, body.discountCode, {
      activityId: body.activityId,
      actor: { customerProfileId: profileId, ip },
      now: calendar.now,
    })
  }

  private courtLimit(profileId: string | null, date: LocalDate, calendar: Calendar): Promise<number> {
    return this.checkout.courtLimit(this.txHost.tx, { profileId, date, now: calendar.now })
  }

  private async calendar(): Promise<Calendar> {
    const centre = this.centres.get()
    if (!centre) throw new Error('Booking reads need a resolved centre (CentreScope required).')
    const now = new Date()
    const today = todayIn(centre.timezone, now)
    const profileId = await this.callerProfileId()
    const memberships =
      profileId === null ? [] : await this.holdings.membershipHorizons(this.txHost.tx, profileId, today)
    return { now, tz: centre.timezone, today, profileId, memberships }
  }

  /** The last date this caller can book the activity (RES-4, MEM-1). */
  private lastDateOf(activity: BookingActivity, calendar: Calendar): LocalDate {
    return effectiveLastDate(calendar.today, activity.horizonDays, calendar.memberships)
  }

  /** Whether this caller can book the activity on a date, as far as the horizon goes (RES-4, MEM-1). */
  private reachOf(activity: BookingActivity, calendar: Calendar): (date: LocalDate) => boolean {
    return (date) => withinHorizon(date, calendar.today, activity.horizonDays, calendar.memberships)
  }

  /**
   * One activity with its live courts; unknown, foreign or not booked → 404 (XC-3, passes design §2.1); archived → 409 CATALOGUE_ITEM_ARCHIVED, as the
   * price check answers it.
   */
  private async activity(activityId: string): Promise<BookingActivity> {
    const row = await this.txHost.tx.activity.findUniqueOrThrow({
      where: { id: activityId, bookable: true },
      select: ACTIVITY_SELECT,
    })
    if (row.archivedAt)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'The activity is archived.')
    return activityOf(row)
  }

  private async liveActivities(tx: TenantTx): Promise<BookingActivity[]> {
    const rows = await tx.activity.findMany({
      where: { archivedAt: null, bookable: true, resources: { some: { resource: { archivedAt: null } } } },
      select: ACTIVITY_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      take: ACTIVITIES_MAX,
    })
    return rows.map(activityOf)
  }

  /** RES-8: only the courts of `surface`, filtered after the resolve. */
  private withSurface(activity: BookingActivity, surface: string | undefined): BookingActivity {
    if (surface === undefined) return activity
    return { ...activity, resources: activity.resources.filter((resource) => resource.surface === surface) }
  }

  /** One resolve and one bookings query over `from`…`to`, then the free time of each date. */
  private async freeTime(
    activity: BookingActivity,
    from: LocalDate,
    to: LocalDate,
    calendar: Calendar,
  ): Promise<FreeTimeDay[]> {
    const tx = this.txHost.tx
    const rows = await this.availability.resolve(tx, {
      audience: AvailabilityAudienceEnum.CUSTOMER,
      activityId: activity.id,
      from,
      to,
      now: calendar.now,
      withinHorizon: this.reachOf(activity, calendar),
    })
    const courts = new Set(activity.resources.map((resource) => resource.id))
    const availability = rows.filter((row) => courts.has(row.resourceId))
    const bookings = await tx.booking.findMany({
      where: {
        resourceId: { in: [...courts] },
        status: { notIn: [...INACTIVE_STATUSES] },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
        startsAt: { lt: instantAt(to, DAY_END_MINUTE, calendar.tz) },
        endsAt: { gt: instantAt(from, 0, calendar.tz) },
      },
      select: { resourceId: true, status: true, holdExpiresAt: true, origin: true, startsAt: true, endsAt: true },
    })
    const blocking = bookings.filter((booking) => blocksTime(booking, calendar.now))
    const options = { slotMinutes: activity.slotMinutes, now: calendar.now, tz: calendar.tz }
    return datesBetween(from, to).map((date) => freeTimeOf(date, availability, blocking, options))
  }

  private async oneDay(activity: BookingActivity, date: LocalDate, calendar: Calendar): Promise<FreeTimeDay> {
    const [day] = await this.freeTime(activity, date, date, calendar)
    if (!day) throw new Error(`No free time was computed for ${date}.`)
    return day
  }

  private countOf(day: FreeTimeDay, activity: BookingActivity, calendar: Calendar): DayCount {
    const freeCount = freeStartsOf(day, shortestOf(activity)).length
    const state = dayStateOf(day, freeCount, {
      today: calendar.today,
      withinHorizon: this.reachOf(activity, calendar),
      now: calendar.now,
    })
    return { state, freeCount: state === 'free' ? freeCount : 0 }
  }

  /**
   * BKG-15 (design §2.11, §5.1), on a sold-out day only: the nearest free times for the default length (one more
   * resolve over today … the horizon end, at most 31 days) with their prices, and every other live activity with space
   * that day (one resolve each).
   */
  private async alternatives(
    activity: BookingActivity,
    day: FreeTimeDay,
    state: DayState,
    profileId: string | null,
    calendar: Calendar,
  ): Promise<ResolvedAlternatives | null> {
    if (state !== 'sold_out') return null
    const minutes = defaultOf(activity)
    // The resolver's 31-day bound, centred on the chosen date and clamped to [today, the horizon end] (L1).
    const horizonEnd = this.lastDateOf(activity, calendar)
    const earliest = addDays(day.date, -HALF_WINDOW)
    const from = earliest > calendar.today ? earliest : calendar.today
    const latest = addDays(from, WINDOW_DAYS - 1)
    const to = latest < horizonEnd ? latest : horizonEnd
    const window = await this.freeTime(activity, from, to, calendar)
    const starts = nearestStartsOf(day.date, window, { minutes, from, to })
    const nearest: ResolvedAlternatives['nearest'] = []
    for (const date of [...new Set(starts.map((start) => start.date))]) {
      const onDate = starts.filter((start) => start.date === date)
      const prices = await this.pricing.priceSlots(
        {
          activityId: activity.id,
          date,
          resources: [...new Set(onDate.map((start) => start.resourceId))].map((id) => ({
            id,
            slotStarts: onDate.filter((start) => start.resourceId === id).map((start) => start.startsAt),
          })),
          customerProfileId: profileId,
          minutes,
        },
        calendar.now,
      )
      for (const start of onDate)
        nearest.push({
          ...start,
          minutes,
          priceMinor: prices.get(start.resourceId)?.get(start.startsAt.toISOString()) ?? null,
        })
    }
    const otherActivities: ResolvedAlternatives['otherActivities'] = []
    for (const other of await this.liveActivities(this.txHost.tx)) {
      if (other.id === activity.id) continue
      const otherDay = await this.oneDay(other, day.date, calendar)
      const space = spaceOf(otherDay, shortestOf(other))
      if (space.freeCount > 0) otherActivities.push({ activityId: other.id, name: other.name, ...space })
    }
    return { nearest, otherActivities }
  }

  /** The caller's live watch on the date and why they may not book (design §2.7); null without a profile here. */
  private async me(profileId: string | null, activityId: string, date: LocalDate, calendar: Calendar): Promise<DayMe> {
    if (profileId === null) return null
    const tx = this.txHost.tx
    const watch: BookingWatch | null =
      date < calendar.today
        ? null
        : await tx.bookingWatch.findFirst({
            where: { customerProfileId: profileId, activityId, date: fromLocalDate(date), deletedAt: null },
          })
    return { watch, blocked: await this.eligibility.blockOf(tx, profileId, calendar.now) }
  }

  /**
   * The caller's profile at this centre (`ownProfileId`, centre filtered explicitly), or null: a guest, or a signed-in
   * caller (staff included) without a profile here, who sees the default prices.
   */
  private async callerProfileId(): Promise<string | null> {
    const actor = this.actors.find()
    if (!actor) return null
    const centre = this.centres.get()
    if (!centre) throw new Error('Booking reads need a resolved centre (CentreScope required).')
    return ownProfileId(this.txHost.tx, { subject: actor.subject, centreId: centre.id })
  }
}
