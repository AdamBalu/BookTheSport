import type { LocalDate } from '../../catalogue/availability/local-time'
import type { BookingStatusValue } from '../bookings/booking-status'

/** What the settlement says of a booking's own price (court time, surcharges, add-ons). */
export type CustomerPaymentState = 'paid' | 'partly_paid' | 'unpaid'

/** A due part's kind as the desk names it: a fee (by its line) or a booking's charge. */
export type CustomerDebtKind = 'cancellation_fee' | 'no_show_fee' | 'charge'

/** A booking of the customer, as the card and the history dialog list it (customers design §4.2 `CustomerBookingDto`). */
export interface CustomerBookingRow {
  id: string
  /** The centre-local date of the start. */
  date: LocalDate
  startMinute: number
  /** 1440 for an end at midnight. */
  endMinute: number
  minutes: number
  activityName: string
  resourceName: string
  /** Effective: a stale hold reads `expired` (`effectiveStatus`). */
  status: BookingStatusValue
  payment: { state: CustomerPaymentState; payLater: boolean; outstandingMinor: number }
  /** Σ the booking's cancellation and no-show fee lines; null without one. */
  feeMinor: number | null
}

/** One unpaid item: a past-due part with its outstanding amount, as `SETTLEMENT.outstandingPastDue` names it. */
export interface CustomerDebtItem {
  orderId: string
  bookingId: string | null
  kind: CustomerDebtKind
  amountMinor: number
  outstandingMinor: number
  dueAt: Date
  booking: {
    date: LocalDate
    startMinute: number
    activityName: string
    resourceName: string
    payLater: boolean
  } | null
  /** The percent tier of the booking's policy the fee was charged at ("Storno poplatek 50 %"); null for a fixed fee. */
  feeRateBp: number | null
}

/** BKG-7 for the card: the centre's rule, the strikes in its window and whether the customer is limited now. */
export interface CustomerLimit {
  enabled: boolean
  count: number
  periodDays: number
  depositMinor: number
  strikes: number
  lateCancels: number
  noShows: number
  limited: boolean
  liftedAt: Date | null
}

/** Everything booking-owned the customer card shows (customers design §2.3). */
export interface CustomerCardBookings {
  /** Taking place and not over yet, by start: today's first; at most `CARD_UPCOMING_MAX`. */
  upcoming: CustomerBookingRow[]
  /** Bookings ever confirmed (status not `held` / `expired`). */
  historyCount: number
  debt: { owedMinor: number; items: CustomerDebtItem[] }
  limit: CustomerLimit
}

export type CustomerBookingScope = 'upcoming' | 'past'
