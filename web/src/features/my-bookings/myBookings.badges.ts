import type { BookingStatus, MyBookingSummaryDto } from 'src/api/model'

export type Badge = {
  tone: 'accent' | 'pending' | 'neutral' | 'danger' | 'done' | 'benefit'
  key: string
  minor?: number
  values?: { count: number; name?: string; total?: number }
}

const ACTIVE: readonly BookingStatus[] = ['held', 'confirmed_unpaid', 'confirmed_paid', 'checked_in']

export const isActive = (status: BookingStatus) => ACTIVE.includes(status)

// An upcoming booking with money still to pay and no cards to settle at the desk: the customer may pay it online (G-P6).
// What the api charges is the order's figure: a booking's own outstanding can stand above it.
export const payableOnline = (
  {
    status,
    payment,
    orderPayableMinor,
    benefit,
    endsAt,
  }: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'orderPayableMinor' | 'benefit' | 'endsAt'>,
  now = Date.now(),
) =>
  status === 'confirmed_unpaid' &&
  payment.outstandingMinor > 0 &&
  orderPayableMinor > 0 &&
  !benefit &&
  Date.parse(endsAt) > now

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
export const paymentBadge = ({ payment }: Pick<MyBookingSummaryDto, 'payment'>): Badge => {
  if (payment.state === 'paid') return { tone: 'accent', key: 'myBookings.badge.paid' }
  const key = payment.state === 'partly_paid' ? 'myBookings.detail.payAtDesk' : 'myBookings.badge.unpaid'
  return { tone: 'pending', key, minor: payment.outstandingMinor }
}

type OwedBooking = Pick<MyBookingSummaryDto, 'status' | 'owedMinor' | 'fee' | 'endsAt'>

// What reads as a debt on a booking: what the ledger says it owes past due, on the card, the detail, the order and the
// wallet alike. A booking still ahead has its payment badge to say what is due, so only a fee is a debt of its own there.
// Ended is read from `endsAt` whatever the status, as the wallet reads it: a confirmed booking past its end (imported
// history, before completion, check-in mode `everyone`) owes what the ledger says.
export const debtOf = ({ status, owedMinor, fee, endsAt }: OwedBooking, now = Date.now()) => {
  const running = isActive(status) && Date.parse(endsAt) > now
  return running ? (fee?.outstandingMinor ?? 0) : owedMinor
}

const CHECKED_IN: Badge = { tone: 'done', key: 'myBookings.badge.checkedIn' }

type BenefitStage = 'pending' | 'visited' | null

// Where a booking's cards stand (G-B8): waiting for the desk, or settled by a visit. No line for a no-show or a
// cancelled court: nothing was used, and what they owe is their fee.
export const benefitStage = ({ status, benefit }: Pick<MyBookingSummaryDto, 'status' | 'benefit'>): BenefitStage => {
  if (!benefit) return null
  if (status === 'checked_in' || status === 'completed') return 'visited'
  return status === 'confirmed_unpaid' || status === 'confirmed_paid' ? 'pending' : null
}

// G-B8: a pending booking shows the cards to bring and the use's remainder, never its outstanding (the full price until
// the desk confirms the cards, design §13.2). A visited one keeps what the settlement left, also once it has ended.
const benefitBadges = (booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'benefit'>): Badge[] | null => {
  const { benefit, payment, status } = booking
  const stage = benefitStage(booking)
  if (!benefit || !stage) return null
  if (stage === 'pending') {
    const cards: Badge = {
      tone: 'benefit',
      key: 'myBookings.badge.benefit',
      values: { name: benefit.providerName, count: benefit.cardsDeclared },
    }
    return benefit.remainderMinor > 0
      ? [cards, { tone: 'pending', key: 'myBookings.badge.remainder', minor: benefit.remainderMinor }]
      : [cards]
  }
  const main = status === 'checked_in' ? CHECKED_IN : statusBadge(status)
  return [
    ...(main ? [main] : []),
    ...(payment.outstandingMinor > 0
      ? [{ tone: 'pending' as const, key: 'myBookings.badge.unpaid', minor: payment.outstandingMinor }]
      : []),
  ]
}

// A card's badges: the payment of an upcoming booking, the status of a past one (Zrušeno with its storno when one
// was charged), then what it owes (G20 "Dluh 150 Kč"). "Odbaveno" (G-K21) sits before the payment while the
// booking runs and replaces it once the booking has ended.
export const cardBadges = (
  booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'fee' | 'owedMinor' | 'endsAt' | 'benefit'>,
  now = Date.now(),
): Badge[] => {
  const cards = benefitBadges(booking)
  if (cards) return cards
  const { status, fee } = booking
  // What was written off is no longer charged: all of it leaves a booking that is plainly cancelled.
  const chargedMinor = fee === null ? 0 : fee.amountMinor - fee.waivedMinor
  const main =
    status === 'cancelled' && chargedMinor > 0
      ? { tone: 'neutral' as const, key: 'myBookings.badge.cancelledFee', minor: chargedMinor }
      : (statusBadge(status) ?? paymentBadge(booking))
  const debtMinor = debtOf(booking, now)
  const debt = debtMinor > 0 ? [{ tone: 'pending' as const, key: 'myBookings.badge.debt', minor: debtMinor }] : []
  if (status !== 'checked_in') return [main, ...debt]
  return Date.parse(booking.endsAt) > now ? [CHECKED_IN, main, ...debt] : [CHECKED_IN, ...debt]
}
