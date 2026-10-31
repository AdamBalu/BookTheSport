import { BookingEventKind, BookingStatus, Language, NotificationKind } from '../../../generated/prisma'
import { outboxRow } from '../../notifications/outbox'

/** A booking leaving `held`, as its event says it: a confirmation and a paid payment both. */
export const confirmedEvent = (providerId: string | null, cards: number) => ({
  kind: BookingEventKind.status_changed,
  fromStatus: BookingStatus.held,
  toStatus: BookingStatus.confirmed_unpaid,
  ...(providerId !== null && cards > 0 ? { details: { benefit: { providerId, cards } } } : {}),
})

/** The order's one `booking_confirmed` e-mail (design §18.4): notifications renders every court in one message. */
export const bookingConfirmedRow = (
  profile: { id: string; centreId: string; language: Language },
  orderId: string,
  now: Date,
) =>
  outboxRow({
    centreId: profile.centreId,
    recipientProfileId: profile.id,
    language: profile.language,
    kind: NotificationKind.booking_confirmed,
    dedupeIds: [orderId],
    payload: { orderId },
    sendAfter: now,
  })
