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

/** The statuses `booking_no_overlap` ignores: a booking in one of them holds no court time. */
const FREE_STATUSES: BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

export interface SlotRequest {
  centreId: string
  /** Every court the booking takes at this time (one order of N courts, design §18.5). */
  resourceIds: readonly string[]
  startsAt: Date
  endsAt: Date
  status: BookingStatus
  origin?: BookingOrigin
  /** Keep the asked slot even when it is taken: the caller books the overlap on purpose (`booking_no_overlap`). */
  exactSlot?: boolean
  /** Move in whole steps of this many minutes from the asked start (the api's grid), not to the end of the clash. */
  stepMinutes?: number
}

/**
 * The asked slot when its courts are free then, else the first free one after it. A booking that holds court time (any
 * status but cancelled/expired, not imported history) must not overlap another one (`booking_no_overlap`), and callers
 * pick random or fixed times that a seed row or an earlier fixture can already occupy. A slot that holds no court time,
 * or one asked with `exactSlot`, is never moved.
 */
export async function freeSlot(tx: OwnerTx, slot: SlotRequest): Promise<{ startsAt: Date; endsAt: Date }> {
  const length = slot.endsAt.getTime() - slot.startsAt.getTime()
  const step = (slot.stepMinutes ?? 0) * 60_000
  const holdsCourt = !FREE_STATUSES.includes(slot.status) && slot.origin !== BookingOrigin.imported_history
  let startsAt = slot.startsAt
  for (;;) {
    const endsAt = new Date(startsAt.getTime() + length)
    if (!holdsCourt || slot.exactSlot) return { startsAt, endsAt }
    const clash = await tx.booking.findFirst({
      where: {
        centreId: slot.centreId,
        resourceId: { in: [...slot.resourceIds] },
        status: { notIn: FREE_STATUSES },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      orderBy: { endsAt: 'desc' },
      select: { endsAt: true },
    })
    if (!clash) return { startsAt, endsAt }
    const gap = clash.endsAt.getTime() - startsAt.getTime()
    startsAt = new Date(startsAt.getTime() + (step > 0 ? Math.ceil(gap / step) * step : gap))
  }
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
  /** Book the asked time even when it is taken: the caller tests the overlap itself. */
  exactSlot?: boolean
}

/**
 * A booking written as the owner, with its order and a `created` event, outside the api: a fixture for what other
 * writers (the desk, the seed, an earlier request) left behind. No lines, no participants. It takes the asked time when
 * the court is free then, else the next free one (`freeSlot`).
 */
export async function ownerBooking(
  tx: OwnerTx,
  input: OwnerBookingInput,
): Promise<{ bookingId: string; orderId: string }> {
  const { centreId } = input
  const { startsAt, endsAt } = await freeSlot(tx, { ...input, resourceIds: [input.resourceId] })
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
      startsAt,
      endsAt,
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
