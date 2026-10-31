/**
 * What a calendar block tells reception (reception-calendar design §2.2, §2.6). Pure (depcruise
 * `reception-calendar-pure`): derived on every read from the booking, its resource's hours and closures that day and
 * the settlement figures; never stored, never e-mailed.
 */
import type { InstantRange } from '../../catalogue/availability/availability.types'
import { blocksTime, BookingStatusValue, effectiveStatus } from '../bookings/booking-status'

/** The one mark of a block, the first that applies (§2.2). */
export type Attention = 'no_show' | 'closure' | 'outside_hours' | 'verify_benefit' | 'unpaid'

export type PaymentState = 'paid' | 'partly_paid' | 'unpaid'

export interface AttentionBooking {
  status: BookingStatusValue
  holdExpiresAt: Date | null
  origin: 'native' | 'imported' | 'imported_history'
  startsAt: Date
  endsAt: Date
}

/** The booking's resource on its date: the open hours (staff audience) and the closures overlapping the day. */
export interface AttentionDay {
  open: readonly InstantRange[]
  closures: readonly InstantRange[]
}

/** §2.2: `total` = Σ the booking's price and reversal lines; `settled` from `SETTLEMENT` only. */
export function paymentOf(totalMinor: number, settledMinor: number): { state: PaymentState; outstandingMinor: number } {
  const settled = Math.min(settledMinor, totalMinor)
  const state: PaymentState = settled >= totalMinor ? 'paid' : settled > 0 ? 'partly_paid' : 'unpaid'
  return { state, outstandingMinor: Math.max(0, totalMinor - settled) }
}

const overlaps = (a: InstantRange, b: InstantRange): boolean => a.startsAt < b.endsAt && a.endsAt > b.startsAt

/** Whether `booking` lies inside the union of `open` (adjacent and overlapping ranges merged). */
function insideOpen(booking: InstantRange, open: readonly InstantRange[]): boolean {
  const sorted = [...open].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  const merged: InstantRange[] = []
  for (const range of sorted) {
    const last = merged.at(-1)
    if (last !== undefined && range.startsAt <= last.endsAt)
      merged[merged.length - 1] = {
        startsAt: last.startsAt,
        endsAt: range.endsAt > last.endsAt ? range.endsAt : last.endsAt,
      }
    else merged.push(range)
  }
  return merged.some((range) => range.startsAt <= booking.startsAt && booking.endsAt <= range.endsAt)
}

/**
 * §2.2, first that applies: `no_show`; `closure` (an active closure of its resource overlaps it, RES-7); `outside_hours`
 * (not inside its resource's open hours that day, §2.6; `day` null = nothing open); `verify_benefit` (a `confirmed_*`
 * booking whose cards wait for the desk, past ones too, benefit-cards design §2.5); `unpaid` (active, not held, something
 * outstanding). Imported history is read-only and never asks for anything; a booking that no longer blocks its time
 * (none is shown) has no mark either.
 */
export function attentionOf(
  booking: AttentionBooking,
  day: AttentionDay | null,
  outstandingMinor: number,
  pendingBenefit: boolean,
  now: Date,
): Attention | null {
  const status = effectiveStatus(booking, now)
  if (booking.origin === 'imported_history') return null
  if (status === 'no_show') return 'no_show'
  if (!blocksTime(booking, now)) return null
  if (day?.closures.some((closure) => overlaps(closure, booking))) return 'closure'
  if (day === null || !insideOpen(booking, day.open)) return 'outside_hours'
  if (pendingBenefit && (status === 'confirmed_unpaid' || status === 'confirmed_paid')) return 'verify_benefit'
  if (status !== 'held' && outstandingMinor > 0) return 'unpaid'
  return null
}
