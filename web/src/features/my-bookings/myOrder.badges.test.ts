import { createInstance } from 'i18next'

import cs from 'src/i18n/locales/cs/translation.json'

import { courtBadge, debtBeyondFees, orderBadges, orderStateBadges, paymentBeyondDebts } from './myOrder.badges'

import type { MyBookingSummaryDto, MyOrderSummaryDto } from 'src/api/model'

const NOW = Date.parse('2026-11-02T12:00:00.000Z')
const AHEAD = '2026-11-02T18:00:00.000Z'
const OVER = '2026-11-02T10:00:00.000Z'

const court = (change: Partial<MyBookingSummaryDto> = {}) =>
  ({
    status: 'confirmed_paid',
    endsAt: AHEAD,
    fee: null,
    benefit: null,
    payment: { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 },
    owedMinor: change.fee?.outstandingMinor ?? 0,
    ...change,
  }) as MyBookingSummaryDto

const order = (bookings: MyBookingSummaryDto[], change: Partial<MyOrderSummaryDto> = {}): MyOrderSummaryDto => ({
  orderId: 'order',
  bookings,
  totalMinor: 74000,
  payment: { state: 'paid', payLater: false, settledMinor: 74000, outstandingMinor: 0 },
  benefit: null,
  ...change,
})

const keys = (badges: { key: string }[]) => badges.map(({ key }) => key)

describe('orderStateBadges', () => {
  it('counts a state only some courts share, and reads plainly when all do', () => {
    const cancelled = court({ status: 'cancelled' })
    expect(orderStateBadges([cancelled, court()], NOW)).toEqual([
      { tone: 'neutral', key: 'myBookings.badge.someCancelled', values: { count: 1, total: 2 } },
    ])
    expect(orderStateBadges([cancelled, cancelled], NOW)).toEqual([
      { tone: 'neutral', key: 'myBookings.badge.cancelled' },
    ])
  })

  it('counts each state that differs: checked in, played by its status or by its time, no-show', () => {
    expect(
      keys(
        orderStateBadges(
          [
            court({ status: 'checked_in' }),
            court({ status: 'completed', endsAt: OVER }),
            court({ endsAt: OVER }),
            court({ status: 'no_show', endsAt: OVER }),
            court(),
          ],
          NOW,
        ),
      ),
    ).toEqual(['myBookings.badge.someCheckedIn', 'myBookings.badge.someCompleted', 'myBookings.badge.someNoShow'])
  })
})

describe('courtBadge', () => {
  it('has no badge for a court still ahead, and its own state otherwise', () => {
    expect(courtBadge(court(), NOW)).toBeNull()
    expect(courtBadge(court({ status: 'cancelled' }), NOW)?.key).toBe('myBookings.badge.cancelled')
    expect(courtBadge(court({ endsAt: OVER }), NOW)?.key).toBe('myBookings.badge.completed')
  })
})

describe('orderBadges', () => {
  it('keeps the payment state beside the count of a partly cancelled order', () => {
    expect(keys(orderBadges(order([court({ status: 'cancelled' }), court()]), NOW))).toEqual([
      'myBookings.badge.someCancelled',
      'myBookings.badge.paid',
    ])
  })

  it('says nothing of payment once every court is cancelled, and names a charged fee and its debt', () => {
    const cancelled = court({ status: 'cancelled' })
    expect(keys(orderBadges(order([cancelled, cancelled]), NOW))).toEqual(['myBookings.badge.cancelled'])
    const charged = court({ status: 'cancelled', fee: { amountMinor: 15000, outstandingMinor: 15000, waivedMinor: 0 } })
    expect(orderBadges(order([charged, charged]), NOW)).toEqual([
      { tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: 30000 },
      { tone: 'pending', key: 'myBookings.badge.debt', minor: 30000 },
    ])
  })

  it('takes what was written off out of a cancelled order: neither a fee charged nor a debt', () => {
    const waived = court({ status: 'cancelled', fee: { amountMinor: 15000, outstandingMinor: 0, waivedMinor: 15000 } })
    expect(keys(orderBadges(order([waived, waived]), NOW))).toEqual(['myBookings.badge.cancelled'])
    const part = court({ status: 'cancelled', fee: { amountMinor: 15000, outstandingMinor: 10000, waivedMinor: 5000 } })
    expect(orderBadges(order([part, part]), NOW)).toEqual([
      { tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: 20000 },
      { tone: 'pending', key: 'myBookings.badge.debt', minor: 20000 },
    ])
  })

  describe('a no-show court, whose ledger figure is its fee', () => {
    const fee = { amountMinor: 22000, outstandingMinor: 22000, waivedMinor: 0 }
    const noShow = court({
      status: 'no_show',
      endsAt: OVER,
      fee,
      payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 22000 },
    })
    const played = court({ status: 'completed', endsAt: OVER })
    const clear = { state: 'paid', payLater: true, settledMinor: 0, outstandingMinor: 0 } as const
    const waived = court({
      status: 'no_show',
      endsAt: OVER,
      fee: { amountMinor: 22000, outstandingMinor: 0, waivedMinor: 22000 },
      payment: clear,
    })

    it('written off with nothing ever paid: neither paid nor a debt', () => {
      const all = { ...order([waived, waived]), payment: clear }
      expect(keys(orderBadges(all, NOW))).toEqual(['myBookings.badge.noShow'])
      expect(paymentBeyondDebts(all, NOW).feeOnly).toBe(true)
    })

    const unpaid = (outstandingMinor: number, settledMinor = 0) =>
      ({ state: settledMinor > 0 ? 'partly_paid' : 'unpaid', payLater: true, settledMinor, outstandingMinor }) as const

    it('owes one debt with the other court played and paid, the figures of the real stack', () => {
      const badges = orderBadges(order([played, noShow], { payment: unpaid(22000, 22000) }), NOW)
      expect(keys(badges)).toEqual([
        'myBookings.badge.someCompleted',
        'myBookings.badge.someNoShow',
        'myBookings.badge.debt',
      ])
      expect(badges.at(-1)?.minor).toBe(22000)
    })

    it('owes one debt with every court a no-show', () => {
      expect(orderBadges(order([noShow, noShow], { payment: unpaid(44000) }), NOW)).toEqual([
        { tone: 'danger', key: 'myBookings.badge.noShow' },
        { tone: 'pending', key: 'myBookings.badge.debt', minor: 44000 },
      ])
    })

    it('still names what the other court owes, apart from the fee', () => {
      const owing = court({
        status: 'completed',
        endsAt: OVER,
        payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 22000 },
      })
      expect(orderBadges(order([owing, noShow], { payment: unpaid(44000) }), NOW).slice(-2)).toEqual([
        { tone: 'pending', key: 'myBookings.badge.unpaid', minor: 22000 },
        { tone: 'pending', key: 'myBookings.badge.debt', minor: 22000 },
      ])
    })

    it('keeps the paid badge of a court still ahead', () => {
      const badges = orderBadges(order([court(), noShow], { payment: unpaid(22000, 37000) }), NOW)
      expect(keys(badges)).toEqual(['myBookings.badge.someNoShow', 'myBookings.badge.paid', 'myBookings.badge.debt'])
    })

    it('reads no debt once the fee came from the payment', () => {
      const settled = court({
        status: 'no_show',
        endsAt: OVER,
        fee: { amountMinor: 22000, outstandingMinor: 0, waivedMinor: 0 },
        payment: { state: 'paid', payLater: false, settledMinor: 22000, outstandingMinor: 0 },
      })
      expect(keys(orderBadges(order([played, settled]), NOW))).toEqual([
        'myBookings.badge.someCompleted',
        'myBookings.badge.someNoShow',
        'myBookings.badge.paid',
      ])
    })
  })

  describe('a debt the ledger holds on a court, beyond any fee', () => {
    const owes = (outstandingMinor: number) =>
      ({ state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor }) as const
    const history = (status: MyBookingSummaryDto['status'] = 'completed', minor = 5000) =>
      court({ status, endsAt: OVER, owedMinor: minor, payment: owes(minor) })

    it('played: the order reads the debt once, with no second payment figure', () => {
      const clear = { state: 'paid', payLater: false, settledMinor: 0, outstandingMinor: 0 } as const
      const paidCourt = court({ status: 'completed', endsAt: OVER, payment: clear })
      const whole = order([history(), paidCourt], { payment: owes(5000) })
      expect(orderBadges(whole, NOW)).toEqual([
        { tone: 'neutral', key: 'myBookings.badge.completed' },
        { tone: 'pending', key: 'myBookings.badge.debt', minor: 5000 },
      ])
      expect(paymentBeyondDebts(whole, NOW).feeOnly).toBe(true)
    })

    it('a no-show with no fee: what is owed really is not its fee, and it still reads', () => {
      expect(orderBadges(order([history('no_show')], { payment: owes(5000) }), NOW)).toContainEqual({
        tone: 'pending',
        key: 'myBookings.badge.debt',
        minor: 5000,
      })
    })

    it('a cancelled court stays out of the payment, and its debt still reads', () => {
      const whole = order([history('cancelled'), court()], {
        payment: { ...owes(0), state: 'paid', settledMinor: 37000 },
      })
      expect(paymentBeyondDebts(whole, NOW).payment.outstandingMinor).toBe(0)
      expect(orderBadges(whole, NOW)).toContainEqual({ tone: 'pending', key: 'myBookings.badge.debt', minor: 5000 })
    })

    it('money not yet due stays the payment, as "Nezaplaceno"', () => {
      const notDue = court({ status: 'completed', endsAt: OVER, owedMinor: 0, payment: owes(5000) })
      expect(orderBadges(order([notDue], { payment: owes(5000) }), NOW).at(-1)).toEqual({
        tone: 'pending',
        key: 'myBookings.badge.unpaid',
        minor: 5000,
      })
    })

    it('debtBeyondFees is what no fee of a cancelled court names', () => {
      const fee = { amountMinor: 2000, outstandingMinor: 2000, waivedMinor: 0 }
      expect(
        debtBeyondFees([
          { fee, owedMinor: 7000 },
          { fee: null, owedMinor: 5000 },
        ]),
      ).toBe(10000)
      expect(debtBeyondFees([{ fee, owedMinor: 2000 }])).toBe(0)
    })
  })

  it('claims no payment for imported history, where nothing was paid or owed', () => {
    const played = court({ status: 'completed', endsAt: OVER })
    const nothing = { state: 'paid', payLater: false, settledMinor: 0, outstandingMinor: 0 } as const
    expect(keys(orderBadges(order([played, played], { payment: nothing }), NOW))).toEqual([
      'myBookings.badge.completed',
    ])
  })

  it('shows the cards to bring while a court waits for the desk', () => {
    const benefit = {
      providerName: 'MultiSport',
      cardsDeclared: 2,
      cardsUsed: null,
      coveredMinor: 37000,
      remainderMinor: 37000,
    }
    const carded = court({ status: 'confirmed_unpaid', benefit })
    expect(keys(orderBadges(order([carded, carded], { benefit }), NOW))).toEqual([
      'myBookings.badge.benefit',
      'myBookings.badge.remainder',
    ])
  })
})

describe('the Czech count', () => {
  const copy = async (count: number, total: number) => {
    const i18n = createInstance({ lng: 'cs', resources: { cs: { translation: cs } } })
    await i18n.init()
    return i18n.t('myBookings.badge.someCancelled', {
      count,
      of: i18n.t('myBookings.ofTotal', { count: total }),
    })
  }

  it('agrees with the count and the total', async () => {
    expect(await copy(1, 2)).toBe('Zrušeno 1 ze 2')
    expect(await copy(2, 3)).toBe('Zrušeny 2 ze 3')
    expect(await copy(3, 4)).toBe('Zrušeny 3 ze 4')
    expect(await copy(5, 6)).toBe('Zrušeno 5 z 6')
  })
})
