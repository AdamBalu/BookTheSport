import { localPartsOf } from '../../src/catalogue/availability/local-time'
import { creditDefaults, expiresOn, expiryAction, validTopUpAmount } from '../../src/sales/credit/credit-rules'

const OFF = { presetsMinor: [], customAllowed: false, customMinMinor: null, customMaxMinor: null }
const PRESETS = { ...OFF, presetsMinor: [50_000, 100_000, 200_000] }
const RANGE = { ...OFF, customAllowed: true, customMinMinor: 10_000, customMaxMinor: 2_000_000 }
const BOTH = { ...RANGE, presetsMinor: [5_000_000] }

/** Credit design §2.3, §2.8: the pure rules, one per customer and reception alike. */
describe('credit rules', () => {
  describe('validTopUpAmount', () => {
    it.each([50_000, 100_000, 200_000])('takes the preset %d', (amount) => {
      expect(validTopUpAmount(PRESETS, amount, 'CZK')).toBe('valid')
    })

    it('refuses what is no preset when no custom amount is allowed', () => {
      expect(validTopUpAmount(PRESETS, 60_000, 'CZK')).toBe('invalid')
    })

    it.each([
      ['the bottom of the range', 10_000, 'valid'],
      ['the top of the range', 2_000_000, 'valid'],
      ['inside it', 123_400, 'valid'],
      ['just below it', 9_900, 'invalid'],
      ['just above it', 2_000_100, 'invalid'],
      ['zero', 0, 'invalid'],
      ['a negative amount', -10_000, 'invalid'],
    ])('reads %s of the range', (_label, amount, verdict) => {
      expect(validTopUpAmount(RANGE, amount, 'CZK')).toBe(verdict)
    })

    it('takes a preset outside the custom range', () => {
      expect(validTopUpAmount(BOTH, 5_000_000, 'CZK')).toBe('valid')
    })

    it('is off with no preset and no custom amount, whatever the amount', () => {
      expect(validTopUpAmount(OFF, 50_000, 'CZK')).toBe('off')
      expect(validTopUpAmount(OFF, 50_050, 'CZK')).toBe('off')
    })

    it.each([
      ['haléře', 10_050, 'CZK'],
      ['cents', 10_050, 'EUR'],
      ['a fraction of a minor unit', 10_000.5, 'CZK'],
    ] as const)('refuses %s: a top-up is whole units, so cash never rounds', (_label, amount, currency) => {
      expect(validTopUpAmount(RANGE, amount, currency)).toBe('invalid')
    })
  })

  describe('creditDefaults', () => {
    it('starts from the drawn figures of each currency', () => {
      expect(creditDefaults('CZK')).toEqual({ minMinor: 10_000, maxMinor: 2_000_000 })
      expect(creditDefaults('EUR')).toEqual({ minMinor: 500, maxMinor: 100_000 })
    })
  })

  describe('expiresOn', () => {
    it.each([
      ['2026-03-15', 12, '2027-03-15'],
      ['2026-01-31', 1, '2026-02-28'],
      ['2027-12-31', 2, '2028-02-29'],
      ['2026-08-31', 3, '2026-11-30'],
      ['2026-11-30', 3, '2027-02-28'],
      ['2026-06-15', 120, '2036-06-15'],
    ])('%s plus %d months is %s, clamped to the month', (anchor, months, expected) => {
      expect(expiresOn(anchor, months)).toBe(expected)
    })

    it.each([
      // 23:30 local on the night summer time ends: 00:30 UTC on the Sunday is still the Sunday in Prague.
      ['2026-10-25T00:30:00.000Z', '2027-10-25'],
      // The first instant of the local day the clocks go forward, an hour off from UTC.
      ['2026-03-28T23:00:00.000Z', '2027-03-29'],
      // Late evening local: the UTC date is a day behind the local one.
      ['2026-07-31T22:30:00.000Z', '2027-08-01'],
    ])('runs from the centre-local date of %s, over DST', (instant, expected) => {
      expect(expiresOn(localPartsOf(new Date(instant), 'Europe/Prague').date, 12)).toBe(expected)
    })
  })

  describe('expiryAction', () => {
    const LAST_DAY = '2026-12-31'
    const action = (today: string, warning: { sentOn: string | null } | null) =>
      expiryAction({ today, expiresOn: LAST_DAY, warning })

    it('does nothing with no date', () => {
      expect(expiryAction({ today: '2026-12-31', expiresOn: null, warning: null })).toBe('none')
    })

    it.each([
      ['31 days before', '2026-11-30', 'none'],
      ['30 days before', '2026-12-01', 'warn'],
      ['on the last day', LAST_DAY, 'warn'],
      ['after it: only now do its 30 days start', '2027-01-20', 'warn'],
    ])('with no warning yet, %s', (_label, today, expected) => {
      expect(action(today, null)).toBe(expected)
    })

    it.each([
      ['pending', { sentOn: null }, '2027-06-01'],
      ['failed or skipped: never sent', { sentOn: null }, '2030-01-01'],
    ])('never expires on a warning %s', (_label, warning, today) => {
      expect(action(today, warning)).toBe('none')
    })

    it('never expires on the last day itself, however old the warning', () => {
      expect(action(LAST_DAY, { sentOn: '2026-01-01' })).toBe('none')
    })

    it('waits 30 days from the day the warning went out', () => {
      const warning = { sentOn: '2026-12-20' }
      expect(action('2027-01-18', warning)).toBe('none') // 29 days
      expect(action('2027-01-19', warning)).toBe('expire') // 30 days
      expect(action('2027-02-19', warning)).toBe('expire')
    })

    it('expires the first day after the date on a warning sent in good time', () => {
      expect(action('2027-01-01', { sentOn: '2026-12-01' })).toBe('expire')
    })
  })
})
