import { type Badge, benefitStage, debtOf, paymentBadge } from './myBookings.badges'

import type { BookingStatus, MyBookingSummaryDto, MyOrderSummaryDto } from 'src/api/model'

type CourtState = 'checked_in' | 'completed' | 'no_show' | 'cancelled' | 'expired'
type Court = Pick<MyBookingSummaryDto, 'status' | 'endsAt'>

const OVER: readonly BookingStatus[] = ['completed', 'no_show', 'cancelled', 'expired']

// In the order the badges read: what happens now, what happened, then what no longer takes place.
const STATES: readonly { state: CourtState; tone: Badge['tone']; key: string; someKey: string }[] = [
  { state: 'checked_in', tone: 'done', key: 'myBookings.badge.checkedIn', someKey: 'myBookings.badge.someCheckedIn' },
  { state: 'completed', tone: 'neutral', key: 'myBookings.badge.completed', someKey: 'myBookings.badge.someCompleted' },
  { state: 'no_show', tone: 'danger', key: 'myBookings.badge.noShow', someKey: 'myBookings.badge.someNoShow' },
  { state: 'cancelled', tone: 'neutral', key: 'myBookings.badge.cancelled', someKey: 'myBookings.badge.someCancelled' },
  { state: 'expired', tone: 'neutral', key: 'myBookings.badge.expired', someKey: 'myBookings.badge.someExpired' },
]

// A court whose time is over reads as played even before the completion job has written it, as a mixed order can show
// it under upcoming; null is a court still ahead, which needs no badge of its own.
export const courtState = ({ status, endsAt }: Court, now = Date.now()): CourtState | null => {
  if (OVER.includes(status)) return status as CourtState
  if (Date.parse(endsAt) <= now) return 'completed'
  return status === 'checked_in' ? 'checked_in' : null
}

// Whether an order's courts share a day and a whole window: the heading can then carry them.
export const sharedWhen = (courts: readonly Pick<MyBookingSummaryDto, 'date' | 'startMinute' | 'endMinute'>[]) => {
  const [first] = courts
  const sameDay = courts.every(({ date }) => date === first?.date)
  const sameTime =
    sameDay &&
    courts.every(({ startMinute, endMinute }) => startMinute === first?.startMinute && endMinute === first.endMinute)
  return { sameDay, sameTime }
}

export const courtBadge = (court: Court, now = Date.now()): Badge | null => {
  const state = courtState(court, now)
  const found = STATES.find((candidate) => candidate.state === state)
  return found ? { tone: found.tone, key: found.key } : null
}

// A state every court shares reads plainly; a state only some share shows how many (owner, 2026-11-02), so a partly
// cancelled order never reads as cancelled.
export const orderStateBadges = (courts: readonly Court[], now = Date.now()): Badge[] =>
  STATES.flatMap(({ state, tone, key, someKey }): Badge[] => {
    const count = courts.filter((court) => courtState(court, now) === state).length
    if (count === 0) return []
    return count === courts.length ? [{ tone, key }] : [{ tone, key: someKey, values: { count, total: courts.length } }]
  })

const sumFees = (
  courts: readonly Pick<MyBookingSummaryDto, 'fee'>[],
  part: 'amountMinor' | 'outstandingMinor' | 'waivedMinor',
) => courts.reduce((total, { fee }) => total + (fee?.[part] ?? 0), 0)

// "Storno poplatek" of an order with every court cancelled: one sum per status, as no single status may speak for fees
// that differ. What is neither owed nor written off was paid.
export const cancelledFeeParts = (courts: readonly Pick<MyBookingSummaryDto, 'fee'>[]) => {
  const owedMinor = sumFees(courts, 'outstandingMinor')
  const waivedMinor = sumFees(courts, 'waivedMinor')
  return [
    {
      tone: 'accent' as const,
      key: 'myBookings.detail.paid',
      minor: sumFees(courts, 'amountMinor') - owedMinor - waivedMinor,
    },
    { tone: 'neutral' as const, key: 'myBookings.detail.waived', minor: waivedMinor },
    { tone: 'pending' as const, key: 'myBookings.badge.debt', minor: owedMinor },
  ].filter(({ minor }) => minor > 0)
}

// What cancelled courts owe that no fee of theirs names: an imported debt on them, "Platba" of the cancelled order's card.
export const debtBeyondFees = (courts: readonly Pick<MyBookingSummaryDto, 'fee' | 'owedMinor'>[]) =>
  courts.reduce((total, { owedMinor }) => total + owedMinor, 0) - sumFees(courts, 'outstandingMinor')

// What a court owes as a debt is its debt badge's to name (a no-show's fee, a played court's unpaid charge): as on its own
// card, it adds no payment. What the order owes beyond its debts; `feeOnly` when that is nothing and no court is still
// ahead to say it is paid. A fee written off with nothing ever paid is the same: nothing is due, and nothing was paid to
// claim. A cancelled court is outside the order's payment, so its debt is not taken from it.
const isNoShow = ({ status }: Pick<MyBookingSummaryDto, 'status'>) => status === 'no_show'
const leftTheOrder = ({ status }: Pick<MyBookingSummaryDto, 'status'>) => status === 'cancelled' || status === 'expired'

export const paymentBeyondDebts = (
  { bookings, payment }: Pick<MyOrderSummaryDto, 'bookings' | 'payment'>,
  now = Date.now(),
) => {
  const debtMinor = bookings
    .filter((booking) => !leftTheOrder(booking))
    .reduce((total, booking) => total + Math.min(debtOf(booking, now), booking.payment.outstandingMinor), 0)
  const outstandingMinor = payment.outstandingMinor - debtMinor
  const waived = payment.settledMinor === 0 && sumFees(bookings.filter(isNoShow), 'waivedMinor') > 0
  const clear = (debtMinor > 0 || waived) && outstandingMinor === 0
  const ahead = bookings.some((booking) => courtState(booking, now) === null)
  return {
    ahead,
    feeOnly: clear && !ahead,
    payment: { ...payment, state: clear ? ('paid' as const) : payment.state, outstandingMinor },
  }
}

// The cards to bring while any court still waits for the desk (G-B8); otherwise what is paid or due. An order that is
// over with nothing ever paid (imported history, a free court) claims no payment.
const moneyBadges = (order: MyOrderSummaryDto, now: number): Badge[] => {
  const { bookings, benefit, totalMinor } = order
  if (bookings.every(({ status }) => status === 'cancelled' || status === 'expired')) return []
  if (benefit && bookings.some((booking) => benefitStage(booking) === 'pending')) {
    const cards: Badge = {
      tone: 'benefit',
      key: 'myBookings.badge.benefit',
      values: { name: benefit.providerName, count: benefit.cardsDeclared },
    }
    return benefit.remainderMinor > 0
      ? [cards, { tone: 'pending', key: 'myBookings.badge.remainder', minor: benefit.remainderMinor }]
      : [cards]
  }
  const { ahead, feeOnly, payment } = paymentBeyondDebts(order, now)
  if (feeOnly) return []
  if (payment.state === 'paid' && !ahead && (totalMinor === 0 || payment.settledMinor === 0)) return []
  return [paymentBadge({ payment })]
}

// The card of a multi-court order: the counted states, the order's one payment state, then what the fees left due.
export const orderBadges = (order: MyOrderSummaryDto, now = Date.now()): Badge[] => {
  const courts = order.bookings
  const charged = sumFees(courts, 'amountMinor') - sumFees(courts, 'waivedMinor')
  const debt = courts.reduce((total, court) => total + debtOf(court, now), 0)
  const allCancelled = courts.every(({ status }) => status === 'cancelled')
  const states: Badge[] =
    allCancelled && charged > 0
      ? [{ tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: charged }]
      : orderStateBadges(courts, now)
  return [
    ...states,
    ...moneyBadges(order, now),
    ...(debt > 0 ? [{ tone: 'pending' as const, key: 'myBookings.badge.debt', minor: debt }] : []),
  ]
}
