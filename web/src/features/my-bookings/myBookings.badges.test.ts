import { cardBadges } from './myBookings.badges'

import type { BookingPaymentDto } from 'src/api/model'

const ENDS_AT = '2026-10-31T18:00:00.000Z'
const paid = { state: 'paid', outstandingMinor: 0 } as BookingPaymentDto
const keys = (badges: ReturnType<typeof cardBadges>) => badges.map(({ key }) => key)

describe('cardBadges (G-K21)', () => {
  const booking = { status: 'checked_in', payment: paid, fee: null, endsAt: ENDS_AT, benefit: null } as const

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

describe('cardBadges with benefit cards (G-B8)', () => {
  const use = {
    providerName: 'MultiSport',
    cardsDeclared: 2,
    cardsUsed: null,
    coveredMinor: 15000,
    remainderMinor: 15000,
  }
  const unpaid = { state: 'unpaid', outstandingMinor: 30000 } as BookingPaymentDto
  const booking = { status: 'confirmed_unpaid', payment: unpaid, fee: null, endsAt: ENDS_AT, benefit: use } as const
  const later = Date.parse('2026-11-01T00:00:00.000Z')

  it("shows the cards to bring and the use's remainder, never the outstanding full price", () => {
    const badges = cardBadges(booking)

    expect(keys(badges)).toEqual(['myBookings.badge.benefit', 'myBookings.badge.remainder'])
    expect(badges[0]).toMatchObject({ tone: 'benefit', values: { name: 'MultiSport', count: 2 } })
    expect(badges[1]?.minor).toBe(15000)
  })

  it('shows only the cards when nothing is left', () => {
    expect(keys(cardBadges({ ...booking, benefit: { ...use, remainderMinor: 0 } }))).toEqual([
      'myBookings.badge.benefit',
    ])
  })

  it('keeps what the settlement left after the visit, also once the booking has ended', () => {
    const visited = {
      ...booking,
      status: 'checked_in',
      payment: { state: 'partly_paid', outstandingMinor: 15000 } as BookingPaymentDto,
      benefit: { ...use, cardsUsed: 1 },
    } as const
    const badges = cardBadges(visited, later)

    expect(keys(badges)).toEqual(['myBookings.badge.checkedIn', 'myBookings.badge.unpaid'])
    expect(badges[1]?.minor).toBe(15000)
    expect(keys(cardBadges({ ...visited, status: 'completed' }, later))).toEqual([
      'myBookings.badge.completed',
      'myBookings.badge.unpaid',
    ])
    expect(keys(cardBadges({ ...visited, payment: paid }, later))).toEqual(['myBookings.badge.checkedIn'])
  })

  it('leaves a no-show to its status and fee', () => {
    const noShow = {
      ...booking,
      status: 'no_show',
      fee: { amountMinor: 30000, outstandingMinor: 30000, waivedMinor: 0 },
    } as const

    expect(keys(cardBadges(noShow))).toEqual(['myBookings.badge.noShow', 'myBookings.badge.debt'])
  })

  describe('a written-off fee', () => {
    const fee = (outstandingMinor: number, waivedMinor: number) => ({
      amountMinor: 30000,
      outstandingMinor,
      waivedMinor,
    })

    it('owes nothing on a no-show once it is waived whole', () => {
      const noShow = { ...booking, status: 'no_show', fee: fee(0, 30000) } as const
      expect(keys(cardBadges(noShow))).toEqual(['myBookings.badge.noShow'])
    })

    it('owes the remainder only when part of it is waived', () => {
      const noShow = { ...booking, status: 'no_show', fee: fee(20000, 10000) } as const
      expect(cardBadges(noShow)).toContainEqual({ tone: 'pending', key: 'myBookings.badge.debt', minor: 20000 })
    })

    it('leaves a cancelled booking plainly cancelled once it is waived whole', () => {
      const cancelled = { ...booking, status: 'cancelled', fee: fee(0, 30000) } as const
      expect(keys(cardBadges(cancelled))).toEqual(['myBookings.badge.cancelled'])
    })

    it('names only what stands of a cancellation fee when part of it is waived', () => {
      const cancelled = { ...booking, status: 'cancelled', fee: fee(20000, 10000) } as const
      expect(cardBadges(cancelled)).toEqual([
        { tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: 20000 },
        { tone: 'pending', key: 'myBookings.badge.debt', minor: 20000 },
      ])
    })
  })
})
