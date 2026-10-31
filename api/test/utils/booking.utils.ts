import { randomBytes } from 'node:crypto'

import { BookingOrigin, BookingStatus, Currency } from '../../generated/prisma'
import { instantAt, LocalDate } from '../../src/catalogue/availability/local-time'
import { OwnerTx } from './centre.utils'

export const PRAGUE = 'Europe/Prague'

/** The instant of `hh:mm` on a jih (Europe/Prague) local date. */
export const jihAt = (date: LocalDate, time: string): Date => {
  const [hours, minutes] = time.split(':').map(Number)
  return instantAt(date, (hours ?? 0) * 60 + (minutes ?? 0), PRAGUE)
}

export interface OwnerBookingInput {
  centreId: string
  profileId: string
  activityId: string
  resourceId: string
  startsAt: Date
  endsAt: Date
  status: BookingStatus
  holdExpiresAt?: Date | null
  currency?: Currency
  /** Another court of this order (design §18.5); a new order when absent. */
  orderId?: string
  origin?: BookingOrigin
  createdAt?: Date
}

/**
 * A booking written as the owner, with its order and a `created` event, outside the api: a fixture for what other
 * writers (the desk, the seed, an earlier request) left behind. No lines, no participants.
 */
export async function ownerBooking(
  tx: OwnerTx,
  input: OwnerBookingInput,
): Promise<{ bookingId: string; orderId: string }> {
  const { centreId } = input
  const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId, archivedAt: null } })
  const order = input.orderId
    ? { id: input.orderId }
    : await tx.order.create({
        data: { centreId, customerProfileId: input.profileId, currency: input.currency ?? Currency.CZK },
        select: { id: true },
      })
  const booking = await tx.booking.create({
    data: {
      centreId,
      resourceId: input.resourceId,
      activityId: input.activityId,
      orderId: order.id,
      bookerProfileId: input.profileId,
      cancellationPolicyId: policy.id,
      status: input.status,
      source: 'online',
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      holdExpiresAt: input.holdExpiresAt ?? null,
      qrToken: randomBytes(32).toString('base64url'),
      ...(input.origin === undefined ? {} : { origin: input.origin }),
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
    },
    select: { id: true },
  })
  await tx.bookingEvent.create({
    data: { centreId, bookingId: booking.id, kind: 'created', toStatus: input.status, actorKind: 'system' },
  })
  return { bookingId: booking.id, orderId: order.id }
}
