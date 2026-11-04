import { getI18n } from 'react-i18next'

import { ModuleLiveKind } from 'src/api/model'

import { liveItemsText, moduleNames, parseLiveDetails } from './moduleLive.format'

const t = () => getI18n().t

describe('moduleLive.format', () => {
  it('reads kind:count, and a kind alone where no count applies', () => {
    expect(parseLiveDetails(['top_up_rule'])).toEqual([{ kind: 'top_up_rule', count: null }])
    expect(parseLiveDetails(['upcoming_bookings:3', 'refund_to_credit'])).toEqual([
      { kind: 'upcoming_bookings', count: 3 },
      { kind: 'refund_to_credit', count: null },
    ])
  })

  it('drops a kind this build does not know, and one that lost its count', () => {
    expect(parseLiveDetails(['from_a_newer_api:2', 'open_bookings', 'open_bookings:x', 'live_refunds:1'])).toEqual([
      { kind: 'live_refunds', count: 1 },
    ])
    expect(liveItemsText([{ kind: 'from_a_newer_api' as ModuleLiveKind, count: 2 }], t())).toBe('')
  })

  it.each(['cs', 'en'])('has every kind in %s, plural by count', async (language) => {
    await getI18n().changeLanguage(language)
    for (const kind of Object.values(ModuleLiveKind)) {
      for (const count of [1, 2, 5]) {
        const uncounted = kind === 'refund_to_credit' || kind === 'top_up_rule'
        const text = liveItemsText([{ kind, count: uncounted ? null : count }], t())
        expect(text).not.toContain('platform.centres')
        expect(text).not.toContain('{{')
        if (!uncounted) expect(text).toContain(String(count))
      }
    }
  })

  it('declines each count in Czech and joins the items', async () => {
    await getI18n().changeLanguage('cs')
    expect(liveItemsText(parseLiveDetails(['upcoming_bookings:5', 'open_bookings:1', 'unpaid_items:2']), t())).toBe(
      '5 nadcházejících rezervací, 1 neuzavřená rezervace, 2 neuhrazené položky',
    )
  })

  it('names modules in the order given', () => {
    expect(moduleNames(['reservations', 'credit'], t())).toBe('Reservations, Credit')
  })
})
