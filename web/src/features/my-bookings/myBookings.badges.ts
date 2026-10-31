import type { BookingStatus, MyBookingSummaryDto } from 'src/api/model'

type Badge = { tone: 'accent' | 'pending' | 'neutral' | 'danger' | 'done'; key: string; minor?: number }

const ACTIVE: readonly BookingStatus[] = ['held', 'confirmed_unpaid', 'confirmed_paid', 'checked_in']

export const isActive = (status: BookingStatus) => ACTIVE.includes(status)

// Mockup .badge on a past booking (G20, G25): Proběhlo, Zrušeno, Nedostavení (G20 draws "Nedostavil se"), Vypršela.
export const statusBadge = (status: BookingStatus): Badge | null => {
  switch (status) {
    case 'completed':
      return { tone: 'neutral', key: 'myBookings.badge.completed' }
    case 'cancelled':
      return { tone: 'neutral', key: 'myBookings.badge.cancelled' }
    case 'no_show':
      return { tone: 'danger', key: 'myBookings.badge.noShow' }
    case 'expired':
      return { tone: 'neutral', key: 'myBookings.badge.expired' }
    default:
      return null
  }
}

// Partly paid: the rest is due at the desk ("Na recepci · …"), not unpaid as a whole.
const paymentBadge = ({ payment }: Pick<MyBookingSummaryDto, 'payment'>): Badge => {
  if (payment.state === 'paid') return { tone: 'accent', key: 'myBookings.badge.paid' }
  const key = payment.state === 'partly_paid' ? 'myBookings.detail.payAtDesk' : 'myBookings.badge.unpaid'
  return { tone: 'pending', key, minor: payment.outstandingMinor }
}

const CHECKED_IN: Badge = { tone: 'done', key: 'myBookings.badge.checkedIn' }

// A card's badges: the payment of an upcoming booking, the status of a past one (Zrušeno with its storno when one
// was charged), then the debt a fee left (G20 "Dluh 150 Kč"). "Odbaveno" (G-K21) sits before the payment while the
// booking runs and replaces it once the booking has ended.
export const cardBadges = (
  booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'fee' | 'endsAt'>,
  now = Date.now(),
): Badge[] => {
  const { status, fee } = booking
  const charged = fee !== null && fee.amountMinor > 0
  const main =
    status === 'cancelled' && charged
      ? { tone: 'neutral' as const, key: 'myBookings.badge.cancelledFee', minor: fee.amountMinor }
      : (statusBadge(status) ?? paymentBadge(booking))
  const debt =
    fee !== null && fee.outstandingMinor > 0
      ? [{ tone: 'pending' as const, key: 'myBookings.badge.debt', minor: fee.outstandingMinor }]
      : []
  if (status !== 'checked_in') return [main, ...debt]
  return Date.parse(booking.endsAt) > now ? [CHECKED_IN, main, ...debt] : [CHECKED_IN, ...debt]
}
