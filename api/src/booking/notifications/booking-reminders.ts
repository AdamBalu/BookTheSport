import { Injectable } from '@nestjs/common'

import { BookingEventKind, BookingOrigin, BookingStatus, NotificationKind, Prisma } from '../../../generated/prisma'
import { outboxRow } from '../../notifications/outbox'
import { TenantTx } from '../../sales/settlement/settlement.port'

const HOUR = 3_600_000

/** What the sweep reads of a booking inside the lead window. */
const REMINDER_SELECT = {
  orderId: true,
  bookerProfileId: true,
  startsAt: true,
  createdAt: true,
  bookerProfile: { select: { language: true } },
  events: {
    where: { kind: BookingEventKind.moved },
    select: { createdAt: true },
    orderBy: { id: 'desc' },
    take: 1,
  },
} satisfies Prisma.BookingSelect

type ReminderRow = Prisma.BookingGetPayload<{ select: typeof REMINDER_SELECT }>

/** Booked or moved after the reminder's moment: the confirmation or the moved e-mail already told the customer. */
function alreadyTold(booking: ReminderRow, leadMs: number): boolean {
  const remindAt = booking.startsAt.getTime() - leadMs
  const movedAt = booking.events[0]?.createdAt.getTime() ?? 0
  return booking.createdAt.getTime() > remindAt || movedAt > remindAt
}

/**
 * Writes the reminder rows that are due (notifications design §2.6): one per order and start, in the booker's language.
 * The key carries the start, so a repeated sweep or a changed lead writes nothing new, and a booking moved to an earlier
 * time gets its one reminder for the new start. A plain injectable over the caller's `tx`, as `HoldExpiryService`.
 */
@Injectable()
export class BookingReminders {
  async writeDue(tx: TenantTx, centre: { id: string; lead: number }, now: Date): Promise<number> {
    if (centre.lead === 0) return 0
    const leadMs = centre.lead * HOUR
    const bookings = await tx.booking.findMany({
      where: {
        status: { in: [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid] },
        origin: { not: BookingOrigin.imported_history },
        startsAt: { gt: now, lte: new Date(now.getTime() + leadMs) },
        deletedAt: null,
        bookerProfile: { reminderEmails: true },
      },
      select: REMINDER_SELECT,
    })
    const due = new Map<string, ReminderRow>()
    for (const booking of bookings) {
      if (!alreadyTold(booking, leadMs)) due.set(`${booking.orderId}:${String(booking.startsAt.getTime())}`, booking)
    }
    if (due.size === 0) return 0
    const { count } = await tx.notificationOutbox.createMany({
      data: [...due.values()].map((booking) =>
        outboxRow({
          centreId: centre.id,
          recipientProfileId: booking.bookerProfileId,
          language: booking.bookerProfile.language,
          kind: NotificationKind.booking_reminder,
          dedupeIds: [booking.orderId, String(Math.floor(booking.startsAt.getTime() / 1000))],
          payload: { orderId: booking.orderId, startsAt: booking.startsAt.toISOString() },
          sendAfter: now,
        }),
      ),
      skipDuplicates: true,
    })
    return count
  }
}
