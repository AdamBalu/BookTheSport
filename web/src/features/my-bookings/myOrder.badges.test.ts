import { createInstance } from 'i18next'

import cs from 'src/i18n/locales/cs/translation.json'

import { courtBadge, orderBadges, orderStateBadges } from './myOrder.badges'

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
    const charged = court({ status: 'cancelled', fee: { amountMinor: 15000, outstandingMinor: 15000 } })
    expect(orderBadges(order([charged, charged]), NOW)).toEqual([
      { tone: 'neutral', key: 'myBookings.badge.cancelledFee', minor: 30000 },
      { tone: 'pending', key: 'myBookings.badge.debt', minor: 30000 },
    ])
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
