import type { BookingStatusValue } from '../bookings/booking-status'

/** What the desk rules read of an activity (catalogue: `slotMinutes`, `minMinutes`, `maxMinutes`). */
export interface DeskLengths {
  slotMinutes: number
  minMinutes: number
  maxMinutes: number
}

const MINUTE_MS = 60_000

/**
 * The lengths reception may book (reception-calendar design §2.3, architect's call 3): every multiple of the slot in
 * `[minMinutes, maxMinutes]`, ascending; the desk is not limited to the online `offeredMinutes`. Pure.
 */
export function deskMinutes({ slotMinutes, minMinutes, maxMinutes }: DeskLengths): number[] {
  const lengths: number[] = []
  if (slotMinutes <= 0) return lengths
  for (let minutes = Math.ceil(minMinutes / slotMinutes) * slotMinutes; minutes <= maxMinutes; minutes += slotMinutes)
    lengths.push(minutes)
  return lengths
}

/** A start on the slot grid from local midnight: a whole minute whose local minute is a multiple of the slot. */
export const isOnSlotGrid = (startsAt: Date, localMinute: number, slotMinutes: number): boolean =>
  startsAt.getTime() % MINUTE_MS === 0 && localMinute % slotMinutes === 0

/**
 * Architect's call 4: a desk booking starts no earlier than the slot that contains now (`startsAt + slot > now`), so a
 * walk-in already on court can still be recorded, while a slot that has ended cannot.
 */
export const startsInTime = (startsAt: Date, slotMinutes: number, now: Date): boolean =>
  startsAt.getTime() + slotMinutes * MINUTE_MS > now.getTime()

/** Why a booking cannot be moved (reception-calendar design §2.4, `BOOKING_NOT_MOVABLE [reason]`). */
export type MoveBlock = 'held' | 'ended' | 'not_active'

/**
 * Architect's call 6: a confirmed booking (`confirmed_unpaid`, `confirmed_paid`) that has not ended moves; a hold, a
 * booking that has ended and anything else (checked in, cancelled, imported history) do not. `status` is effective.
 */
export function moveBlockOf(
  booking: { status: BookingStatusValue; origin: 'native' | 'imported' | 'imported_history'; endsAt: Date },
  now: Date,
): MoveBlock | null {
  if (booking.status === 'held') return 'held'
  const confirmed = booking.status === 'confirmed_unpaid' || booking.status === 'confirmed_paid'
  if (!confirmed || booking.origin === 'imported_history') return 'not_active'
  return booking.endsAt > now ? null : 'ended'
}
