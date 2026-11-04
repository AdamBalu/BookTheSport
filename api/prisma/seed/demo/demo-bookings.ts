import { Currency } from '../../../generated/prisma'
import { addDays, instantAt, LocalDate, todayIn, weekdayOf } from '../../../src/catalogue/availability/local-time'
import {
  BookingRows,
  bookingRows,
  BookingSeed,
  loadActors,
  openRange,
  priceLines,
  Story,
  writeBookings,
} from '../booking.seed'
import { Tx } from '../customers.seed'

/** The courts the week fills, each with its activity, and who books. */
export interface DemoBookingPlan {
  /** `id(kind, n)` of the centre: bookings take kind 9. */
  id: (kind: number, n: number) => string
  courts: { activityId: string; resourceId: string; minutes: number }[]
  /** Desk customers, picked in turn. */
  profileIds: string[]
  /** test-customer's own booking tomorrow evening, on the first court. */
  customerProfileId: string
  /** False: test-customer has no booking here yet, so a rule for new customers asks them (sprint). */
  ownBooking?: false
}

const BOOKING_KIND = 9
/** Three days back, today, four days ahead. */
const FIRST_DAY = -3
const LAST_DAY = 4
const MAX_COURTS = 30
const MAX_SLOTS = 30
const H = (hour: number): number => hour * 60
const CUSTOMER_FROM = H(18)

/** A demo weekday is busier than a weekend morning and every evening is busiest: the share of booked hours, 0–10. */
function demand(weekday: number, hour: number): number {
  const weekend = weekday >= 6
  if (hour >= 17 && hour < 21) return weekend ? 6 : 8
  if (hour >= 15) return weekend ? 5 : 6
  if (hour < 10) return weekend ? 4 : 2
  return weekend ? 5 : 3
}

/** Spreads the bookings without randomness: the same day, court and hour always come out the same. */
const spread = (day: number, court: number, slot: number): number =>
  (day * 7 + court * 13 + slot * 5 + court * slot) % 10

/** `n mod size` that stays at or above 0 for a negative `n` (`%` keeps the sign). */
const wrap = (n: number, size: number): number => ((n % size) + size) % size

const bookingNumber = (dayIndex: number, court: number, slot: number): number =>
  dayIndex * MAX_COURTS * MAX_SLOTS + court * MAX_SLOTS + slot

function storyAt(startsAt: Date, endsAt: Date, now: Date, pick: number): Story {
  if (endsAt <= now) return 'played_paid'
  if (startsAt <= now) return 'checked_in'
  // Most players pay at the desk when they come; some paid ahead.
  return pick % 3 === 0 ? 'paid' : 'unpaid'
}

async function plannedSeeds(
  tx: Tx,
  centreId: string,
  plan: DemoBookingPlan,
  lookups: { now: Date; timezone: string },
): Promise<BookingSeed[]> {
  const { now, timezone } = lookups
  const today = todayIn(timezone, now)
  const tomorrow = addDays(today, 1)
  const [first] = plan.courts
  const seeds: BookingSeed[] = []
  const customerBooking = async (): Promise<BookingSeed | null> => {
    if (plan.ownBooking === false) return null
    const open = await openRange(tx, tomorrow, centreId)
    if (!first || !open || open.to < CUSTOMER_FROM + first.minutes) return null
    return {
      id: plan.id(BOOKING_KIND, 0),
      activityId: first.activityId,
      resourceId: first.resourceId,
      profileId: plan.customerProfileId,
      date: tomorrow,
      from: CUSTOMER_FROM,
      to: CUSTOMER_FROM + first.minutes,
      story: 'paid',
      desk: false,
    }
  }
  const own = await customerBooking()
  if (own) seeds.push(own)
  for (let day = FIRST_DAY; day <= LAST_DAY; day++) {
    const date: LocalDate = addDays(today, day)
    const open = await openRange(tx, date, centreId)
    if (!open) continue
    for (const [court, { activityId, resourceId, minutes }] of plan.courts.entries()) {
      for (let slot = 0, from = open.from; from + minutes <= open.to; slot++, from += minutes) {
        const ownHere = own?.resourceId === resourceId && own.date === date
        if (ownHere && from < own.to && own.from < from + minutes) continue
        const pick = spread(day - FIRST_DAY, court, slot)
        if (pick >= demand(weekdayOf(date), Math.floor(from / 60))) continue
        const startsAt = instantAt(date, from, timezone)
        const endsAt = instantAt(date, from + minutes, timezone)
        seeds.push({
          id: plan.id(BOOKING_KIND, 1 + bookingNumber(day - FIRST_DAY, court, slot)),
          activityId,
          resourceId,
          // Days before today are negative: the index wraps, so a past booking never falls to test-customer.
          profileId: plan.profileIds[wrap(day * 3 + court + slot, plan.profileIds.length)] ?? plan.customerProfileId,
          date,
          from,
          to: from + minutes,
          story: storyAt(startsAt, endsAt, now, pick),
          desk: true,
        })
      }
    }
  }
  return seeds
}

/** Every id the plan can write, so a rerun on another day removes what it no longer books. */
function ownedIds(plan: DemoBookingPlan): string[] {
  const days = LAST_DAY - FIRST_DAY + 1
  return [
    plan.id(BOOKING_KIND, 0),
    ...Array.from({ length: days * MAX_COURTS * MAX_SLOTS }, (_, n) => plan.id(BOOKING_KIND, 1 + n)),
  ]
}

/** The order of a demo booking: its id with its own prefix, one order per booking. */
const orderIdOf = (bookingId: string): string => `0de7${bookingId.slice(4)}`

/**
 * About a week of bookings around the centre-local today, so the calendar looks lived in: played and paid before now,
 * checked in while on, paid ahead or to pay at the desk after. Priced by the centre's own lists through the engine, and
 * written as the dev seed writes jih's bookings, under the centre's current cancellation policy.
 */
export async function seedDemoBookings(
  tx: Tx,
  centreId: string,
  plan: DemoBookingPlan,
  lookups: { now: Date; timezone: string; currency: Currency },
): Promise<void> {
  if (plan.courts.length > MAX_COURTS) throw new Error(`A demo plan books at most ${String(MAX_COURTS)} courts.`)
  const seeds = await plannedSeeds(tx, centreId, plan, lookups)
  const { id: cancellationPolicyId } = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId, archivedAt: null },
    select: { id: true },
  })
  const actors = await loadActors(tx, seeds)
  const all: BookingRows[] = []
  for (const seed of seeds) {
    const startsAt = instantAt(seed.date, seed.from, lookups.timezone)
    const rows = bookingRows(centreId, lookups, actors, seed, await priceLines(tx, lookups, seed, startsAt), orderIdOf)
    all.push({ ...rows, booking: { ...rows.booking, cancellationPolicyId } })
  }
  await writeBookings(tx, centreId, all, ownedIds(plan), orderIdOf, lookups.now)
}
