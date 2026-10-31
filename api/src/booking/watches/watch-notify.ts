import { Language, NotificationKind, Prisma } from '../../../generated/prisma'
import { outboxRow } from '../../notifications/outbox'
import { overlapsWatch, WatchPartName } from './watch-part'

/** A booking whose time became free (cancelled, or a hold that expired), in its centre's local day. */
export interface FreedBooking {
  centreId: string
  id: string
  bookerProfileId: string
  resourceId: string
  /** The freed window, not the booking's current one: a move has already put the booking elsewhere. */
  startsAt: Date
  endsAt: Date
  /** The booking's version when freed: the same booking can free a time again after a move (notifications §7.3). */
  version: number
  /** Minutes of the booking's local date (`endMinute` 1440 for an end at midnight). */
  startMinute: number
  endMinute: number
}

/** A live watch on the booking's local date for an activity the booking's resource serves. */
export interface WatchCandidate {
  id: string
  customerProfileId: string
  part: WatchPartName
  /** The watcher's profile language: the e-mail is written in it. */
  language: Language
}

const bookingPayload = (watchId: string, booking: FreedBooking) => ({
  watchId,
  bookingId: booking.id,
  resourceId: booking.resourceId,
  startsAt: booking.startsAt.toISOString(),
  endsAt: booking.endsAt.toISOString(),
})

/**
 * BKG-16 (design §2.8): one `watch_slot_free` outbox row per watch of **another** profile whose part of the day
 * overlaps the freed time, deduped by `watch_slot_free:<watchId>:<bookingId>:<version>`; the ids of those watches get
 * `notifiedAt`. The payload carries the freed window (notifications design §7.3). An expired hold is told per order (design §18.4: `orderId` set): one row per watch and order,
 * `watch_slot_free:<watchId>:order:<orderId>`, whichever court of the order freed the window. "The first to book gets
 * it": nothing is reserved. Pure: the caller reads the candidates and writes.
 */
export function watchSlotFreeRows(
  booking: FreedBooking,
  watches: readonly WatchCandidate[],
  now: Date,
  orderId: string | null = null,
): { rows: Prisma.NotificationOutboxCreateManyInput[]; watchIds: string[] } {
  const hit = watches.filter(
    (watch) => watch.customerProfileId !== booking.bookerProfileId && overlapsWatch(watch.part, booking),
  )
  return {
    rows: hit.map((watch) =>
      outboxRow({
        centreId: booking.centreId,
        recipientProfileId: watch.customerProfileId,
        language: watch.language,
        kind: NotificationKind.watch_slot_free,
        dedupeIds: orderId === null ? [watch.id, booking.id, String(booking.version)] : [watch.id, 'order', orderId],
        payload: orderId === null ? bookingPayload(watch.id, booking) : { watchId: watch.id, orderId },
        sendAfter: now,
      }),
    ),
    watchIds: hit.map((watch) => watch.id),
  }
}
