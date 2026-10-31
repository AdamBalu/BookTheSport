import { parseAmount, parsePercent, parseWhole, rulesCodecs } from './bookingRules.format'
import { sortedTiers, type TierValues, toRulesValues } from './bookingRules.schema'

import type { BookingRulesDto } from 'src/api/model'

const SUFFIXES = {
  minutes: ['min'],
  hours: ['h'],
  hoursBefore: ['h před začátkem'],
  days: ['den', 'dny', 'dne', 'dní', 'day', 'days'],
} as const
const codecs = rulesCodecs({
  locale: 'cs',
  currency: 'CZK',
  suffixes: SUFFIXES,
  unitText: (unit, count) =>
    `${String(count)} ${{ minutes: 'min', hours: 'h', hoursBefore: 'h před začátkem', days: 'dny' }[unit]}`,
})

const tier = (key: string, beforeStart: string, unit: TierValues['unit'] = 'hours'): TierValues => ({
  key,
  beforeStart,
  unit,
  feeKind: 'percent',
  fee: '50 %',
})

describe('parseWhole', () => {
  it('reads a bare number, its own unit in any plural form and grouped thousands', () => {
    expect(parseWhole('15')).toBe(15)
    expect(parseWhole(' 15 min ', SUFFIXES.minutes)).toBe(15)
    expect(parseWhole('2 dny', SUFFIXES.days)).toBe(2)
    expect(parseWhole('90 DNÍ', SUFFIXES.days)).toBe(90)
    expect(parseWhole('1 day', SUFFIXES.days)).toBe(1)
    expect(parseWhole('10 000', SUFFIXES.hours)).toBe(10_000)
    expect(parseWhole('10 000 h', SUFFIXES.hours)).toBe(10_000)
  })

  it('refuses another unit, a fraction, a sign or a word', () => {
    expect(parseWhole('10 h', SUFFIXES.minutes)).toBeNull()
    expect(parseWhole('30 min', SUFFIXES.hours)).toBeNull()
    expect(parseWhole('2 dny', SUFFIXES.hours)).toBeNull()
    expect(parseWhole('2 dny')).toBeNull()
    expect(parseWhole('1,5', SUFFIXES.hours)).toBeNull()
    expect(parseWhole('-5')).toBeNull()
    expect(parseWhole('abc')).toBeNull()
    expect(parseWhole('')).toBeNull()
  })
})

describe('parsePercent', () => {
  it('reads basis points with either decimal sign and gives them back', () => {
    expect(parsePercent('12,5 %')).toBe(1250)
    expect(parsePercent('12.5')).toBe(1250)
    expect(parsePercent('100 %')).toBe(10_000)
    expect(codecs.fee('percent').format(1250)).toBe('12,5 %')
    expect(codecs.fee('percent').parse(codecs.fee('percent').format(1250))).toBe(1250)
    expect(parsePercent('-5 %')).toBeNull()
    expect(parsePercent('5 h')).toBeNull()
  })
})

describe('parseAmount', () => {
  it('reads an amount as each language writes it', () => {
    expect(parseAmount('1 000 Kč', 'cs', 'CZK')).toBe(100_000)
    expect(parseAmount('1 000,50 Kč', 'cs', 'CZK')).toBe(100_050)
    expect(parseAmount('12.5', 'cs', 'CZK')).toBe(1250)
    expect(parseAmount('CZK 1,000.50', 'en', 'CZK')).toBe(100_050)
    expect(parseAmount('1000', 'en', 'CZK')).toBe(100_000)
    expect(parseAmount('€12.50', 'en', 'EUR')).toBe(1250)
  })

  it('refuses a comma that is not a decimal sign, a sign, letters and other currencies', () => {
    expect(parseAmount('12,50', 'en', 'CZK')).toBeNull()
    expect(parseAmount('1,00', 'en', 'CZK')).toBeNull()
    expect(parseAmount('-5', 'cs', 'CZK')).toBeNull()
    expect(parseAmount('5 abc', 'cs', 'CZK')).toBeNull()
    expect(parseAmount('5 €', 'cs', 'CZK')).toBeNull()
    expect(parseAmount('', 'cs', 'CZK')).toBeNull()
  })
})

describe('the rules round trip', () => {
  it('keeps a days or fixed-fee tier as the api sent it', () => {
    const rules: BookingRulesDto = {
      currency: 'CZK',
      holdMinutes: 15,
      payLater: { activityIds: [], groupIds: [], trustedProfileCount: 0 },
      cancellation: {
        policyId: 'p',
        refundTarget: 'credit',
        refundTargets: ['credit'],
        tiers: [
          { beforeStart: 2, unit: 'days', feeKind: 'fixed', feeValue: 15_000 },
          { beforeStart: 90, unit: 'minutes', feeKind: 'percent', feeValue: 1250 },
        ],
        noShow: { feeKind: 'percent', feeValue: 10_000 },
      },
      lateCancel: { count: 2, periodDays: 90, depositMinor: 100_000 },
      courtLimit: { centre: 4, groups: [] },
      checkIn: { mode: 'when_needed', selfCheckIn: false, kiosks: [], offBlockedByBenefit: false },
      reminderLeadHours: 24,
    }
    const values = toRulesValues(rules, codecs)
    expect(values.tiers.map((row) => [row.beforeStart, row.fee])).toEqual([
      ['2 dny', '150 Kč'],
      ['90 min', '12,5 %'],
    ])
    const read = values.tiers.map((row) => ({
      beforeStart: codecs.threshold(row.unit).parse(row.beforeStart),
      unit: row.unit,
      feeKind: row.feeKind,
      feeValue: codecs.fee(row.feeKind).parse(row.fee),
    }))
    expect(read).toEqual(rules.cancellation.tiers)
    expect(codecs.money.parse(values.deposit)).toBe(rules.lateCancel.depositMinor)
    expect(codecs.days.parse(values.periodDays)).toBe(90)
    expect(codecs.minutes.parse(values.holdMinutes)).toBe(15)
  })
})

describe('sortedTiers', () => {
  it('orders by threshold in minutes across units, longest first', () => {
    const sorted = sortedTiers([tier('a', '6 h'), tier('b', '2 dny', 'days'), tier('c', '90 min', 'minutes')], codecs)
    expect(sorted.map((row) => row.key)).toEqual(['b', 'a', 'c'])
  })

  it('moves nothing while a row is empty or typed in another unit', () => {
    const typing = [tier('a', '6 h'), tier('b', ''), tier('c', '24 h')]
    expect(sortedTiers(typing, codecs)).toBe(typing)
    const wrongUnit = [tier('a', '6 h'), tier('b', '30 min'), tier('c', '24 h')]
    expect(sortedTiers(wrongUnit, codecs)).toBe(wrongUnit)
  })
})
