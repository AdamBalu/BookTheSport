import { cardBadges } from './myBookings.badges'

import type { BookingPaymentDto } from 'src/api/model'

const ENDS_AT = '2026-10-31T18:00:00.000Z'
const paid = { state: 'paid', outstandingMinor: 0 } as BookingPaymentDto
const keys = (badges: ReturnType<typeof cardBadges>) => badges.map(({ key }) => key)

describe('cardBadges (G-K21)', () => {
  const booking = { status: 'checked_in', payment: paid, fee: null, endsAt: ENDS_AT } as const

  it('puts "Odbaveno" before the payment while the booking runs', () => {
    const running = cardBadges(booking, Date.parse('2026-10-31T17:10:00.000Z'))

    expect(keys(running)).toEqual(['myBookings.badge.checkedIn', 'myBookings.badge.paid'])
    expect(running[0]?.tone).toBe('done')
  })

  it('shows only "Odbaveno" once the booking has ended', () => {
    expect(keys(cardBadges(booking, Date.parse('2026-10-31T18:00:00.000Z')))).toEqual(['myBookings.badge.checkedIn'])
  })

  it('leaves a booking that closed by itself as "Proběhlo"', () => {
    expect(keys(cardBadges({ ...booking, status: 'completed' }, Date.parse('2026-11-01T00:00:00.000Z')))).toEqual([
      'myBookings.badge.completed',
    ])
  })
})
