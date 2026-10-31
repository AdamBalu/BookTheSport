/**
 * When a booking may be checked in or undone (check-in design §2.3, §2.6). Pure (depcruise `check-in-pure`): the unions
 * mirror the Prisma enums structurally, so a row from the generated client is accepted as it is.
 */
import { instantAt, localPartsOf } from '../../catalogue/availability/local-time'
import { BookingStatusValue, effectiveStatus } from '../bookings/booking-status'
import { CheckInReason } from './check-in-reasons.port'

/** Check-in opens this long before the start (architect's call 9); it has no upper bound at the desk. */
export const CHECK_IN_OPENS_BEFORE_MINUTES = 60

const MINUTE_MS = 60_000

export type CheckInModeValue = 'when_needed' | 'off' | 'everyone'
export type CheckInRefusal = 'off' | 'too_early' | 'already_checked_in' | 'completed' | 'not_active'
export type UndoRefusal = 'not_checked_in' | 'day_over'

interface CheckInBooking {
  status: BookingStatusValue
  holdExpiresAt: Date | null
  origin: 'native' | 'imported' | 'imported_history'
  startsAt: Date
}

interface CheckInState {
  allowed: boolean
  reason: CheckInRefusal | null
  /** When a `too_early` booking opens; null otherwise. */
  opensAt: Date | null
}

const refused = (reason: CheckInRefusal, opensAt: Date | null = null): CheckInState => ({
  allowed: false,
  reason,
  opensAt,
})

export function checkInState(booking: CheckInBooking, mode: CheckInModeValue, now: Date): CheckInState {
  if (mode === 'off') return refused('off')
  if (booking.origin === 'imported_history') return refused('not_active')
  const status = effectiveStatus(booking, now)
  if (status === 'checked_in') return refused('already_checked_in')
  if (status === 'completed') return refused('completed')
  if (status !== 'confirmed_unpaid' && status !== 'confirmed_paid') return refused('not_active')
  const opensAt = new Date(booking.startsAt.getTime() - CHECK_IN_OPENS_BEFORE_MINUTES * MINUTE_MS)
  return now < opensAt ? refused('too_early', opensAt) : { allowed: true, reason: null, opensAt: null }
}

/** `everyone` → true; `when_needed` → any reason; `off` → false (§2.2). */
export function needsCheckIn(mode: CheckInModeValue, reasons: readonly CheckInReason[]): boolean {
  if (mode === 'off') return false
  return mode === 'everyone' || reasons.length > 0
}

/** A check-in can be undone until the end of the booking's centre-local day (architect's call 7). */
export function undoState(
  booking: Pick<CheckInBooking, 'status' | 'startsAt'>,
  timezone: string,
  now: Date,
): { allowed: boolean; reason: UndoRefusal | null } {
  if (booking.status !== 'checked_in') return { allowed: false, reason: 'not_checked_in' }
  const dayEnd = instantAt(localPartsOf(booking.startsAt, timezone).date, 1440, timezone)
  return now < dayEnd ? { allowed: true, reason: null } : { allowed: false, reason: 'day_over' }
}
