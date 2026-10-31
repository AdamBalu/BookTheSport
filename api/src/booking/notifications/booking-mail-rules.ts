import { blocksTime, BookingStatusValue } from '../bookings/booking-status'

const FIFTEEN_MINUTES_MS = 15 * 60_000

const LIVE: readonly BookingStatusValue[] = ['confirmed_unpaid', 'confirmed_paid', 'checked_in']
const CONFIRMED: readonly BookingStatusValue[] = ['confirmed_unpaid', 'confirmed_paid']

interface Status {
  status: BookingStatusValue
}
type Started = Status & { startsAt: Date }
type Ended = Status & { endsAt: Date }

/** Live = `confirmed_unpaid`, `confirmed_paid` or `checked_in` (design §2.3). */
export const isLive = ({ status }: Status): boolean => LIVE.includes(status)

/** The courts a confirmation lists: live and not ended, as they are now. */
export const isCurrent = (booking: Ended, now: Date): boolean => isLive(booking) && booking.endsAt > now

/** The courts a reminder lists: confirmed, and starting at the row's `startsAt`. */
export const startsThen = (booking: Started, startsAt: Date): boolean =>
  CONFIRMED.includes(booking.status) && booking.startsAt.getTime() === startsAt.getTime()

interface Window {
  resourceId: string
  startsAt: Date
  endsAt: Date
}

const overlapOnResource = (a: Window, b: Window): boolean =>
  a.resourceId === b.resourceId && a.startsAt < b.endsAt && b.startsAt < a.endsAt

/** What a time's other bookings need to say whether they block it. */
export const occupies = blocksTime

/** Each kind's facts, read under the tenant transaction by the source. */
export interface MailFacts {
  booking_confirmed: { bookings: readonly Ended[] }
  booking_reminder: { bookings: readonly Started[]; startsAt: Date }
  booking_cancelled: Status
  booking_moved: Ended & { revision: number; latestRevision: number | null }
  booking_expired: { bookings: readonly Started[]; rebooked: boolean }
  resource_closure: { closure: Window | null; booking: Ended & Window }
  watch_slot_free: {
    /** A live watch's date and today, both in centre time. */
    watch: { date: string; today: string; blockedOnline: boolean } | null
    /** The freed windows; `taken` when another active booking overlaps one on its resource. */
    windows: readonly { endsAt: Date; taken: boolean }[]
  }
}

export type BookingMailKind = keyof MailFacts

const RULES: { [K in BookingMailKind]: (facts: MailFacts[K], now: Date) => boolean } = {
  booking_confirmed: ({ bookings }, now) => bookings.some((booking) => isCurrent(booking, now)),
  booking_reminder: ({ bookings, startsAt }, now) =>
    startsAt > now && bookings.some((booking) => startsThen(booking, startsAt)),
  booking_cancelled: ({ status }) => status === 'cancelled',
  booking_moved: ({ status, endsAt, revision, latestRevision }, now) =>
    CONFIRMED.includes(status) && endsAt > now && revision === latestRevision,
  booking_expired: ({ bookings, rebooked }, now) =>
    bookings.length > 0 &&
    bookings.every(({ status }) => status === 'expired') &&
    bookings.every(({ startsAt }) => startsAt > now) &&
    !rebooked,
  resource_closure: ({ closure, booking }, now) =>
    closure !== null &&
    CONFIRMED.includes(booking.status) &&
    booking.endsAt > now &&
    overlapOnResource(closure, booking),
  watch_slot_free: ({ watch, windows }, now) =>
    watch !== null &&
    watch.date >= watch.today &&
    !watch.blockedOnline &&
    windows.some(({ endsAt, taken }) => endsAt > now && !taken),
}

/**
 * Design §14.1 call 5: a watch gets at most one e-mail per 15 minutes. A true e-mail inside the limit waits rather than
 * ends, or a second time freed would go unheard once the first is retaken. When it may go, or null when it may go now.
 */
export const watchMailDueAt = (lastSentAt: Date | null, now: Date): Date | null => {
  if (lastSentAt === null) return null
  const dueAt = new Date(lastSentAt.getTime() + FIFTEEN_MINUTES_MS)
  return dueAt > now ? dueAt : null
}

/** Design §2.3: whether an e-mail still says something true at send time. A false one ends `skipped` / `stale`. Pure. */
export const isStillTrue = <K extends BookingMailKind>(kind: K, facts: MailFacts[K], now: Date): boolean => {
  const rule: (facts: MailFacts[K], now: Date) => boolean = RULES[kind]
  return rule(facts, now)
}
