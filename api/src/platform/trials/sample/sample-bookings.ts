import { randomBytes } from 'node:crypto'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingSource,
  BookingStatus,
  Currency,
  DuePartPurpose,
  GroupJoinRule,
  OpeningExceptionKind,
  OrderLineKind,
  OrderStatus,
  PriceListStatus,
  Prisma,
} from '../../../../generated/prisma'
import { fromLocalDate, instantAt, LocalDate, toLocalDate, weekdayOf } from '../../../catalogue/availability/local-time'
import { roundHalfUp } from '../../../pricing/engine/money'
import { quote } from '../../../pricing/engine/pricing.engine'
import type { PricingConfig, PricingList, QuoteMembership } from '../../../pricing/engine/pricing.types'
import { linesFromQuote, OrderLineDraft } from '../../../sales/orders/order-lines'
import { postSeededLedger, SeededPaymentFacts } from './sample-ledger'
import { SampleTx as Tx } from './sample-tx'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** How long before the start the late cancellations happened (inside the < 6 h tier) and the free one (outside all). */
const LATE_CANCEL_BEFORE_MS = 5 * HOUR_MS
const FREE_CANCEL_BEFORE_MS = 30 * HOUR_MS
const UNLISTED_VAT_RATE_BP = 2100
/** A held booking was confirmed two minutes after it was created. */
const CONFIRMED_AFTER_MS = 2 * MINUTE_MS
const NO_SHOW_BP = 10_000

/**
 * What happened to a seeded booking, from its creation to its final status:
 * - `stale_hold`: held, its hold ran out a minute ago and the sweep has not run;
 * - `live_hold`: held a minute ago, the hold runs for 14 more minutes (an online checkout in progress);
 * - `timed_out`: held, expired by the sweep;
 * - `unpaid` / `paid`: confirmed with pay later / paid (only the seed reaches `confirmed_paid` before Payments);
 * - `played_*`: confirmed, then completed;
 * - `checked_in`: paid at the desk, then checked in five minutes before the start;
 * - `cancelled_free`: confirmed unpaid, cancelled 30 h before (no tier, no fee, no strike);
 * - `cancelled_late_paid`: paid, cancelled 5 h before: the < 6 h fee, taken from the payment, and a strike;
 * - `no_show_*`: confirmed, no-show: the 100 % fee (from the payment, or due at the end) and a strike.
 */
export type Story =
  | 'stale_hold'
  | 'live_hold'
  | 'timed_out'
  | 'unpaid'
  | 'paid'
  | 'played_paid'
  | 'played_unpaid'
  | 'checked_in'
  | 'cancelled_free'
  | 'cancelled_late_paid'
  | 'no_show_paid'
  | 'no_show_unpaid'

export const FINAL_STATUS: Readonly<Record<Story, BookingStatus>> = {
  stale_hold: BookingStatus.held,
  live_hold: BookingStatus.held,
  timed_out: BookingStatus.expired,
  unpaid: BookingStatus.confirmed_unpaid,
  paid: BookingStatus.confirmed_paid,
  played_paid: BookingStatus.completed,
  played_unpaid: BookingStatus.completed,
  checked_in: BookingStatus.checked_in,
  cancelled_free: BookingStatus.cancelled,
  cancelled_late_paid: BookingStatus.cancelled,
  no_show_paid: BookingStatus.no_show,
  no_show_unpaid: BookingStatus.no_show,
}
const PAID_STORIES: readonly Story[] = ['paid', 'played_paid', 'checked_in', 'cancelled_late_paid', 'no_show_paid']
const HOLD_STORIES: readonly Story[] = ['stale_hold', 'live_hold', 'timed_out']
/** A live hold was created a minute before the run. */
const LIVE_HOLD_AGE_MS = MINUTE_MS
/** A checked-in booking was checked in five minutes before its start. */
const CHECKED_IN_BEFORE_MS = 5 * MINUTE_MS

export interface BookingSeed {
  id: string
  activityId: string
  resourceId: string
  profileId: string
  date: LocalDate
  from: number
  to: number
  story: Story
  /** A desk booking by test-reception (created confirmed, no hold). */
  desk: boolean
  /** The default group's price whatever the profile's groups: the BKG-6 "list price" booking. */
  regularPrice?: boolean
  /** The hourly court time when the seeded lists price nothing for it (the dev seed's Badminton). */
  unlistedHourlyMinor?: number
}

/** What every booking of one run is written against: the run's instant and the centre's zone and currency. */
export interface BookingLookups {
  now: Date
  timezone: string
  currency: PricingConfig['currency']
}

/** A centre's booking rules as the stories read them: its current policy, the hold and the late-cancellation tiers. */
export interface StoryRules {
  policyId: string
  holdMinutes: number
  tiers: readonly { hours: number; bp: number }[]
}

/**
 * The centre-wide hours of a local date: a public holiday's own hours (null: closed), else the schedule in force. The
 * centre is required: the dev seed's owner is a superuser, which row level security does not filter, and every centre's
 * schedule starts on the same day, so without it physical row order picks whose hours these are.
 */
export async function openRange(
  tx: Tx,
  date: LocalDate,
  centreId: string,
): Promise<{ from: number; to: number } | null> {
  const day = fromLocalDate(date)
  const holiday = await tx.openingException.findFirst({
    where: {
      centreId,
      resourceId: null,
      kind: OpeningExceptionKind.public_holiday,
      dateFrom: { lte: day },
      dateTo: { gte: day },
    },
    select: { opensMinute: true, closesMinute: true },
  })
  if (holiday) {
    return holiday.opensMinute === null || holiday.closesMinute === null
      ? null
      : { from: holiday.opensMinute, to: holiday.closesMinute }
  }
  const schedule = await tx.openingSchedule.findFirst({
    where: { centreId, resourceId: null, validFrom: { lte: day } },
    orderBy: { validFrom: 'desc' },
    select: { hours: { where: { weekday: weekdayOf(date) }, select: { opensMinute: true, closesMinute: true } } },
  })
  const [hours] = schedule?.hours ?? []
  return hours ? { from: hours.opensMinute, to: hours.closesMinute } : null
}

export async function isHoliday(tx: Tx, date: LocalDate, centreId: string): Promise<boolean> {
  const day = fromLocalDate(date)
  const count = await tx.openingException.count({
    where: {
      centreId,
      resourceId: null,
      kind: OpeningExceptionKind.public_holiday,
      dateFrom: { lte: day },
      dateTo: { gte: day },
    },
  })
  return count > 0
}

/** The engine's input for one booking, read as `PricingConfigLoader` reads it (pricing design §5), for one date. */
async function pricingConfig(
  tx: Tx,
  lookups: Pick<BookingLookups, 'timezone' | 'currency'>,
  seed: BookingSeed,
): Promise<{ config: PricingConfig; memberships: QuoteMembership[] }> {
  const day = fromLocalDate(seed.date)
  const activity = await tx.activity.findUniqueOrThrow({
    where: { id: seed.activityId },
    select: { slotMinutes: true, centreId: true },
  })
  const resource = await tx.resource.findUniqueOrThrow({
    where: { id: seed.resourceId },
    select: { id: true, surface: true, indoor: true, floodlights: true },
  })
  const lists = await tx.priceList.findMany({
    where: {
      activityId: seed.activityId,
      status: PriceListStatus.published,
      validFrom: { lte: day },
      OR: [{ validTo: null }, { validTo: { gte: day } }],
    },
    select: {
      id: true,
      validFrom: true,
      validTo: true,
      unit: true,
      vatRateBp: true,
      surfaceFilter: true,
      indoorFilter: true,
      rows: {
        select: {
          id: true,
          weekdays: true,
          publicHoliday: true,
          startMinute: true,
          endMinute: true,
          cells: { select: { groupId: true, amountMinor: true } },
        },
        orderBy: [{ startMinute: 'asc' }, { id: 'asc' }],
      },
      surcharges: {
        select: {
          id: true,
          name: true,
          amountMinor: true,
          unit: true,
          weekdays: true,
          publicHoliday: true,
          fromMinute: true,
          toMinute: true,
          appliesIndoor: true,
          appliesFloodlit: true,
          appliesSurface: true,
        },
        orderBy: { id: 'asc' },
      },
    },
    orderBy: { id: 'asc' },
  })
  const priceLists: PricingList[] = lists.map(({ validFrom, validTo, rows, ...list }) => ({
    ...list,
    validFrom: toLocalDate(validFrom),
    validTo: validTo === null ? null : toLocalDate(validTo),
    rows: rows.map(({ cells, ...row }) => ({
      ...row,
      cells: new Map(cells.map((cell) => [cell.groupId, cell.amountMinor])),
    })),
  }))
  const groups = await tx.customerGroup.findMany({
    where: { centreId: activity.centreId },
    select: { id: true, sortOrder: true, joinRule: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  })
  const memberships = seed.regularPrice
    ? []
    : await tx.customerGroupMembership.findMany({
        where: {
          customerProfileId: seed.profileId,
          validFrom: { lte: day },
          OR: [{ validUntil: null }, { validUntil: { gte: day } }],
        },
        select: { groupId: true, validFrom: true, validUntil: true, revokedAt: true },
        orderBy: [{ groupId: 'asc' }, { validFrom: 'asc' }],
      })
  return {
    config: {
      timezone: lookups.timezone,
      currency: lookups.currency,
      activity: { id: seed.activityId, slotMinutes: activity.slotMinutes },
      resource,
      publicHolidays: new Set((await isHoliday(tx, seed.date, activity.centreId)) ? [seed.date] : []),
      priceLists,
      groups: groups.map((g) => ({
        id: g.id,
        sortOrder: g.sortOrder,
        isDefault: g.joinRule === GroupJoinRule.automatic,
      })),
      addOns: [],
      discounts: [],
    },
    memberships: memberships.map((m) => ({
      groupId: m.groupId,
      validFrom: toLocalDate(m.validFrom),
      validUntil: m.validUntil === null ? null : toLocalDate(m.validUntil),
      revokedAt: m.revokedAt,
    })),
  }
}

/**
 * The booking's price lines as the engine quotes them from the seeded lists (the customer's lowest group price, or the
 * default group's for `regularPrice`), written as `linesFromQuote` writes them, `priceRowId` included: the pricing
 * seed keeps its rows by fixed ids. A seed the lists do not price gets one court-time line at its
 * `unlistedHourlyMinor`.
 */
export async function samplePriceLines(
  tx: Tx,
  lookups: Pick<BookingLookups, 'timezone' | 'currency' | 'now'>,
  seed: BookingSeed,
  startsAt: Date,
): Promise<OrderLineDraft[]> {
  const { config, memberships } = await pricingConfig(tx, lookups, seed)
  const minutes = seed.to - seed.from
  const outcome = quote(
    config,
    { startsAt, minutes, addOns: [], customer: { memberships }, bookingKind: 'single' },
    lookups.now,
  )
  if (outcome.ok) return linesFromQuote(outcome.quote, seed.id)
  const hourlyMinor = seed.unlistedHourlyMinor ?? null
  if (hourlyMinor === null)
    throw new Error(`Seeded booking ${seed.id} has no price (${outcome.reason} on ${outcome.date}).`)
  return [
    {
      kind: OrderLineKind.court_time,
      bookingId: seed.id,
      addOnId: null,
      priceListId: null,
      priceRowId: null,
      customerGroupId: null,
      label: null,
      quantity: minutes,
      unitPriceMinor: hourlyMinor,
      amountMinor: roundHalfUp(hourlyMinor * minutes, 60),
      vatRateBp: UNLISTED_VAT_RATE_BP,
    },
  ]
}

/** The fee of the tier a cancellation `beforeMs` before the start falls in: the smallest threshold above it. */
function tierBp(rules: StoryRules, beforeMs: number): number {
  const tiers = rules.tiers.filter((tier) => tier.hours * HOUR_MS > beforeMs)
  return tiers.at(-1)?.bp ?? 0
}

export interface BookingRows {
  /** The fields later steps read are narrowed from the create input's optional and `Skip` unions. */
  booking: Omit<Prisma.BookingUncheckedCreateInput, 'qrToken'> & {
    id: string
    resourceId: string
    bookerProfileId: string
    status: BookingStatus
    startsAt: Date
    endsAt: Date
  }
  order: Prisma.OrderUncheckedCreateInput & { currency: Currency }
  lines: Prisma.OrderLineCreateManyInput[]
  parts: Prisma.OrderDuePartCreateManyInput[]
  payment?: SeededPaymentFacts
  events: Prisma.BookingEventCreateManyInput[]
  participant: Prisma.BookingParticipantCreateManyInput
}

export interface Actors {
  reception: { staffId: string; accountId: string }
  profiles: Map<string, { accountId: string | null; personId: string }>
}

/** Every row of one seeded booking, from its story (design §2.1–2.3: statuses, events, lines and due parts), in its order. */
export function sampleBookingRows(
  centreId: string,
  lookups: Pick<BookingLookups, 'timezone' | 'currency' | 'now'>,
  actors: Actors,
  seed: BookingSeed,
  priced: OrderLineDraft[],
  rules: StoryRules,
  orderIdOfBooking: (bookingId: string) => string,
): BookingRows {
  const { now, timezone } = lookups
  const startsAt = instantAt(seed.date, seed.from, timezone)
  const endsAt = instantAt(seed.date, seed.to, timezone)
  const profile = actors.profiles.get(seed.profileId)
  if (!profile) throw new Error(`Seeded profile ${seed.profileId} is missing; run the identities seed first.`)
  const { story } = seed
  const createdAt =
    story === 'stale_hold'
      ? new Date(now.getTime() - (rules.holdMinutes + 1) * MINUTE_MS)
      : story === 'live_hold'
        ? new Date(now.getTime() - LIVE_HOLD_AGE_MS)
        : startsAt > now
          ? new Date(now.getTime() - DAY_MS)
          : new Date(startsAt.getTime() - 3 * DAY_MS)
  const holdEndsAt = seed.desk ? null : new Date(createdAt.getTime() + rules.holdMinutes * MINUTE_MS)
  const paid = PAID_STORIES.includes(story)
  const payLater = !paid && !HOLD_STORIES.includes(story)
  const status = FINAL_STATUS[story]
  const orderId = orderIdOfBooking(seed.id)

  const customer = { actorKind: ActorKind.customer, actorAccountId: profile.accountId }
  const staff = { actorKind: ActorKind.staff, actorAccountId: actors.reception.accountId }
  const system = { actorKind: ActorKind.system, actorAccountId: null }
  const event = (
    at: Date,
    kind: BookingEventKind,
    fromStatus: BookingStatus | null,
    toStatus: BookingStatus,
    actor: { actorKind: ActorKind; actorAccountId: string | null },
    extra: { limitStrike?: boolean; details?: Prisma.InputJsonObject } = {},
  ): Prisma.BookingEventCreateManyInput => ({
    centreId,
    bookingId: seed.id,
    kind,
    fromStatus,
    toStatus,
    ...actor,
    limitStrike: extra.limitStrike ?? false,
    details: extra.details ?? Prisma.DbNull,
    createdAt: at,
  })

  const base = priced.reduce((sum, line) => sum + line.amountMinor, 0)
  const vatRateBp = priced[0]?.vatRateBp ?? UNLISTED_VAT_RATE_BP
  const confirmed = paid ? BookingStatus.confirmed_paid : BookingStatus.confirmed_unpaid
  const events: Prisma.BookingEventCreateManyInput[] = seed.desk
    ? [event(createdAt, BookingEventKind.created, null, confirmed, staff)]
    : [event(createdAt, BookingEventKind.created, null, BookingStatus.held, customer)]
  if (story === 'timed_out' && holdEndsAt) {
    events.push(event(holdEndsAt, BookingEventKind.status_changed, BookingStatus.held, BookingStatus.expired, system))
  } else if (!seed.desk && story !== 'stale_hold' && story !== 'live_hold') {
    const at = new Date(createdAt.getTime() + CONFIRMED_AFTER_MS)
    events.push(event(at, BookingEventKind.status_changed, BookingStatus.held, confirmed, customer))
  }

  let fee: { kind: OrderLineKind; amountMinor: number; due: boolean } | null = null
  if (story === 'played_paid' || story === 'played_unpaid') {
    events.push(event(endsAt, BookingEventKind.status_changed, confirmed, BookingStatus.completed, staff))
  } else if (story === 'checked_in') {
    const at = new Date(startsAt.getTime() - CHECKED_IN_BEFORE_MS)
    events.push(event(at, BookingEventKind.status_changed, confirmed, BookingStatus.checked_in, staff))
  } else if (story === 'cancelled_free') {
    const at = new Date(startsAt.getTime() - FREE_CANCEL_BEFORE_MS)
    events.push(event(at, BookingEventKind.status_changed, confirmed, BookingStatus.cancelled, customer))
  } else if (story === 'cancelled_late_paid') {
    const at = new Date(startsAt.getTime() - LATE_CANCEL_BEFORE_MS)
    const amountMinor = roundHalfUp(base * tierBp(rules, LATE_CANCEL_BEFORE_MS), 10_000)
    fee = { kind: OrderLineKind.cancellation_fee, amountMinor, due: false }
    events.push(
      event(at, BookingEventKind.status_changed, confirmed, BookingStatus.cancelled, customer, {
        limitStrike: true,
        details: { feeMinor: amountMinor },
      }),
    )
  } else if (story === 'no_show_paid' || story === 'no_show_unpaid') {
    const amountMinor = roundHalfUp(base * NO_SHOW_BP, 10_000)
    fee = { kind: OrderLineKind.no_show_fee, amountMinor, due: story === 'no_show_unpaid' }
    events.push(
      event(endsAt, BookingEventKind.status_changed, confirmed, BookingStatus.no_show, staff, {
        limitStrike: true,
        details: { feeMinor: amountMinor },
      }),
    )
  }

  const lines: Prisma.OrderLineCreateManyInput[] = priced.map((line) => ({ ...line, centreId, orderId }))
  if (fee) {
    lines.push({
      centreId,
      orderId,
      bookingId: seed.id,
      kind: fee.kind,
      quantity: 1,
      unitPriceMinor: fee.amountMinor,
      amountMinor: fee.amountMinor,
      vatRateBp,
    })
  }
  // The charge is due when the hold runs out (a hold, a paid booking) or at the end of play (pay later, ERD Choice 5).
  const parts: Prisma.OrderDuePartCreateManyInput[] = [
    {
      centreId,
      orderId,
      seq: 1,
      purpose: DuePartPurpose.charge,
      amountMinor: base,
      dueAt: holdEndsAt && !payLater ? holdEndsAt : endsAt,
    },
  ]
  if (fee?.due) {
    parts.push({ centreId, orderId, seq: 2, purpose: DuePartPurpose.fee, amountMinor: fee.amountMinor, dueAt: endsAt })
  }
  const orderCancelled = status === BookingStatus.expired || story === 'cancelled_free'

  return {
    booking: {
      id: seed.id,
      centreId,
      resourceId: seed.resourceId,
      activityId: seed.activityId,
      orderId,
      bookerProfileId: seed.profileId,
      cancellationPolicyId: rules.policyId,
      createdByStaffId: seed.desk ? actors.reception.staffId : null,
      status,
      source: seed.desk ? BookingSource.desk : BookingSource.online,
      origin: BookingOrigin.native,
      startsAt,
      endsAt,
      holdExpiresAt: HOLD_STORIES.includes(story) ? holdEndsAt : null,
      payLater,
      pricingTrace: Prisma.DbNull,
      version: 0,
      createdAt,
      deletedAt: null,
    },
    order: {
      id: orderId,
      centreId,
      customerProfileId: seed.profileId,
      createdByStaffId: seed.desk ? actors.reception.staffId : null,
      status: orderCancelled ? OrderStatus.cancelled : OrderStatus.open,
      currency: lookups.currency,
      createdAt,
      deletedAt: null,
    },
    lines,
    parts,
    events,
    participant: { centreId, bookingId: seed.id, personId: profile.personId },
  }
}

/** The seeds' profiles with their accounts and self persons. */
export async function profileActors(tx: Tx, seeds: readonly BookingSeed[]): Promise<Actors['profiles']> {
  const profiles = await tx.customerProfile.findMany({
    where: { id: { in: [...new Set(seeds.map((s) => s.profileId))] } },
    select: { id: true, userAccountId: true, people: { where: { relation: 'self' }, select: { id: true } } },
  })
  return new Map(
    profiles.map((p) => {
      const [self] = p.people
      if (!self) throw new Error(`Seeded profile ${p.id} has no self person.`)
      return [p.id, { accountId: p.userAccountId, personId: self.id }]
    }),
  )
}

/**
 * Writes each booking with its order, lines, due parts, participant and events, then posts what its story says happened
 * to the ledger. Inserts on a fresh centre; on a seed's rerun the order and booking rows are upserted by fixed id after
 * `writeBookings` cleared what hangs off them.
 */
export async function insertBookings(tx: Tx, centreId: string, all: readonly BookingRows[]): Promise<void> {
  for (const rows of all) {
    const { id: orderId, ...order } = rows.order
    await tx.order.upsert({ where: { id: orderId }, create: rows.order, update: order })
    const { id: bookingId, ...booking } = rows.booking
    await tx.booking.upsert({
      where: { id: bookingId },
      // 32 random bytes, base64url (design §2.1); kept on later runs.
      create: { ...rows.booking, qrToken: randomBytes(32).toString('base64url') },
      update: booking,
    })
  }
  await tx.orderLine.createMany({ data: all.flatMap((rows) => rows.lines) })
  await tx.orderDuePart.createMany({ data: all.flatMap((rows) => rows.parts) })
  await tx.bookingParticipant.createMany({ data: all.map((rows) => rows.participant) })
  await tx.bookingEvent.createMany({ data: all.flatMap((rows) => rows.events) })
  await postSeededLedger(tx, centreId, all)
}
