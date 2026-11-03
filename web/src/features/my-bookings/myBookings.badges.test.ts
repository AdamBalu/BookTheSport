import { cardBadges, debtOf } from './myBookings.badges'

import type { BookingPaymentDto } from 'src/api/model'

const ENDS_AT = '2026-10-31T18:00:00.000Z'
const paid = { state: 'paid', outstandingMinor: 0 } as BookingPaymentDto
const keys = (badges: ReturnType<typeof cardBadges>) => badges.map(({ key }) => key)

describe('cardBadges (G-K21)', () => {
  const booking = {
    status: 'checked_in',
    payment: paid,
    fee: null,
    owedMinor: 0,
    endsAt: ENDS_AT,
    benefit: null,
  } as const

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
  const booking = {
    status: 'confirmed_unpaid',
    payment: unpaid,
    fee: null,
    owedMinor: 0,
    endsAt: ENDS_AT,
    benefit: use,
  } as const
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
      owedMinor: 30000,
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
      const noShow = { ...booking, status: 'no_show', fee: fee(0, 30000), owedMinor: 0 } as const
      expect(keys(cardBadges(noShow))).toEqual(['myBookings.badge.noShow'])
    })

    it('owes the remainder only when part of it is waived', () => {
      const noShow = { ...booking, status: 'no_show', fee: fee(20000, 10000), owedMinor: 20000 } as const
      expect(cardBadges(noShow)).toContainEqual({ tone: 'pending', key: 'myBookings.badge.debt', minor: 20000 })
    })

    it('leaves a cancelled booking plainly cancelled once it is waived whole', () => {
      const cancelled = { ...booking, status: 'cancelled', fee: fee(0, 30000), owedMinor: 0 } as const
      expect(keys(cardBadges(cancelled))).toEqual(['myBookings.badge.cancelled'])
    })

    it('names only what stands of a cancellation fee when part of it is waived', () => {
      const cancelled = { ...booking, status: 'cancelled', fee: fee(20000, 10000), owedMinor: 20000 } as const
      expect(cardBadges(cancelled)).toEqual([
        { tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: 20000 },
        { tone: 'pending', key: 'myBookings.badge.debt', minor: 20000 },
      ])
    })
  })
})

describe('what the ledger says is owed on a booking', () => {
  const LATER = Date.parse('2026-11-01T00:00:00.000Z')
  const owes = { state: 'unpaid', settledMinor: 0, payLater: false, outstandingMinor: 5000 } as BookingPaymentDto
  const owing = {
    status: 'completed',
    payment: owes,
    fee: null,
    owedMinor: 5000,
    endsAt: ENDS_AT,
    benefit: null,
  } as const
  const debt = { tone: 'pending', key: 'myBookings.badge.debt', minor: 5000 }

  it('a played booking with a charge debt reads "Dluh" with the amount', () => {
    expect(cardBadges(owing, LATER)).toEqual([{ tone: 'neutral', key: 'myBookings.badge.completed' }, debt])
  })

  it('a no-show with a charge debt and no fee reads it too', () => {
    expect(cardBadges({ ...owing, status: 'no_show' }, LATER)).toContainEqual(debt)
  })

  it('a cancelled booking with a charge debt reads it too', () => {
    expect(cardBadges({ ...owing, status: 'cancelled' }, LATER)).toContainEqual(debt)
  })

  it('a fee and a charge on one booking read as their sum', () => {
    const fee = { amountMinor: 2000, outstandingMinor: 2000, waivedMinor: 0 }
    expect(cardBadges({ ...owing, fee, owedMinor: 7000 }, LATER)).toContainEqual({ ...debt, minor: 7000 })
  })

  it('money not yet due is no debt', () => {
    expect(keys(cardBadges({ ...owing, owedMinor: 0 }, LATER))).toEqual(['myBookings.badge.completed'])
  })

  it('a booking still ahead keeps its payment badge, with no second figure', () => {
    const ahead = { ...owing, status: 'confirmed_unpaid', endsAt: '2026-11-02T18:00:00.000Z' } as const
    expect(keys(cardBadges(ahead, LATER))).toEqual(['myBookings.badge.unpaid'])
    expect(debtOf(ahead, LATER)).toBe(0)
  })

  it('a check-in owes it only once it has ended', () => {
    const running = { ...owing, status: 'checked_in' } as const
    expect(debtOf(running, Date.parse(ENDS_AT) - 1)).toBe(0)
    expect(cardBadges(running, LATER)).toEqual([{ tone: 'done', key: 'myBookings.badge.checkedIn' }, debt])
  })

  // Review 2, finding 4: ended is read from endsAt for every status, as the wallet does: a history row stored
  // confirmed_unpaid, a native one between its end and completion, and check-in mode everyone.
  it.each(['confirmed_unpaid', 'confirmed_paid'] as const)(
    '%s that has ended reads "Dluh" like the wallet',
    (status) => {
      const ended = { ...owing, status }
      expect(debtOf(ended, LATER)).toBe(5000)
      expect(cardBadges(ended, LATER)).toContainEqual(debt)
    },
  )

  it('a confirmed booking still running owes only its fee', () => {
    const fee = { amountMinor: 2000, outstandingMinor: 2000, waivedMinor: 0 }
    const running = { ...owing, status: 'confirmed_unpaid', fee, owedMinor: 7000 } as const
    expect(debtOf(running, Date.parse(ENDS_AT) - 1)).toBe(2000)
    expect(debtOf(running, Date.parse(ENDS_AT))).toBe(7000)
  })
})
