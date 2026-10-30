import type { CustomerBookingDto } from 'src/api/model'

export type BookingBadge = { key: string; tone: 'accent' | 'pending' | 'neutral' | 'danger'; minor?: number }

const PAST: Partial<Record<CustomerBookingDto['status'], BookingBadge>> = {
  completed: { key: 'customerCard.booking.completed', tone: 'neutral' },
  cancelled: { key: 'customerCard.booking.cancelled', tone: 'neutral' },
  no_show: { key: 'customerCard.booking.noShow', tone: 'danger' },
  expired: { key: 'customerCard.booking.expired', tone: 'neutral' },
}

// A booking's badges (D6): an upcoming one's payment ("Zaplaceno", "Na recepci · 370 Kč"); a past one's status as
// screen-account-bookings draws it (Zrušeno with its storno), then the debt its fee left.
export const bookingBadges = ({ status, payment, feeMinor }: CustomerBookingDto): BookingBadge[] => {
  const past = PAST[status]
  if (!past) {
    if (payment.state === 'paid') return [{ key: 'customerCard.booking.paid', tone: 'accent' }]
    const key = payment.payLater ? 'customerCard.booking.atDesk' : 'customerCard.booking.unpaid'
    return [{ key, tone: 'pending', minor: payment.outstandingMinor }]
  }
  const charged = feeMinor !== null && feeMinor > 0
  const main =
    status === 'cancelled' && charged ? { ...past, key: 'customerCard.booking.cancelledFee', minor: feeMinor } : past
  const owed = charged && payment.outstandingMinor > 0
  return owed ? [main, { key: 'customerCard.booking.debt', tone: 'pending', minor: payment.outstandingMinor }] : [main]
}
