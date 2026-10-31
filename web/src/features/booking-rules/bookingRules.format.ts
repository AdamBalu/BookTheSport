import { currencySymbol, formatMoney } from 'src/utils/money'
import { BASIS_POINTS_PER_PERCENT, formatPercent } from 'src/utils/percent'

import type { FeeKind, TimeUnit } from 'src/api/model'
import type { NumberKind } from 'src/utils/numberInput'

const MINOR_PER_MAJOR = 100
// A percentage fee is in basis points, at most 100 %.
export const PERCENT_MAX = 10_000
const MINUTES: Record<TimeUnit, number> = { minutes: 1, hours: 60, days: 1440 }
const MAX_DIGITS = 9
// A whole number, its thousands optionally grouped ("10 000", "10,000"), then whatever follows it.
const WHOLE = /^(\d{1,3}(?:[\s,]\d{3})+|\d+)\s*(.*)$/u
const PERCENT = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/
// Every space, the no-break and narrow no-break spaces Intl writes between digit groups included.
const SPACES = /\s/gu

// A whole number as typed into a cell: bare, or followed by one of its unit's own words (`suffixes`, every plural
// form in every language: "15 min", "90 dní", "2 days"). Any other word ("10 h" in a minutes cell) is null.
export const parseWhole = (text: string, suffixes: readonly string[] = []) => {
  const match = WHOLE.exec(text.trim())
  if (!match) return null
  const digits = (match[1] ?? '').replace(/\D/g, '')
  const suffix = (match[2] ?? '').toLocaleLowerCase()
  if (digits.length > MAX_DIGITS) return null
  if (suffix !== '' && !suffixes.some((word) => word.toLocaleLowerCase() === suffix)) return null
  return Number(digits)
}

// A percentage as typed ("25", "25 %", "12,5 %", "12.5") in basis points; null otherwise.
export const parsePercent = (text: string) => {
  const match = PERCENT.exec(text.trim())
  if (!match) return null
  return Number(match[1]) * BASIS_POINTS_PER_PERCENT + Number((match[2] ?? '').padEnd(2, '0'))
}

const separators = (locale: string) => {
  const parts = new Intl.NumberFormat(locale).formatToParts(1000.5)
  return {
    group: parts.find((part) => part.type === 'group')?.value ?? '',
    decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
  }
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// An amount as typed or as shown ("1000", "1 000 Kč", "12,50", "CZK 1,000.50") in minor units; null otherwise.
// Only the locale's group separator, spaces and the currency (sign or code) are dropped; the locale's decimal sign
// (and "." where it is not the group separator) ends the whole part, so "12,50" in English is not twelve fifty.
export const parseAmount = (text: string, locale: string, currency: string) => {
  const { group, decimal } = separators(locale)
  const bare = [currencySymbol(currency, locale), currency]
    .reduce((rest, sign) => rest.split(sign).join(''), text)
    .replace(SPACES, '')
  const groupSign = group.replace(SPACES, '')
  const decimals = [decimal, ...(groupSign === '.' ? [] : ['.'])].map(escape).join('|')
  const whole = groupSign === '' ? '\\d+' : `\\d{1,3}(?:${escape(groupSign)}\\d{3})+|\\d+`
  const match = new RegExp(`^(${whole})(?:(?:${decimals})(\\d{1,2}))?$`).exec(bare)
  if (!match) return null
  const major = (match[1] ?? '').split(groupSign || ' ').join('')
  if (major.length > MAX_DIGITS) return null
  return Number(major) * MINOR_PER_MAJOR + Number((match[2] ?? '').padEnd(2, '0'))
}

export const thresholdMinutes = (beforeStart: number, unit: TimeUnit) => beforeStart * MINUTES[unit]

export type Codec = {
  kind: NumberKind
  // The words a paste may carry with the number.
  units: readonly string[]
  parse: (text: string) => number | null
  format: (value: number) => string
}

type CodecSource = {
  locale: string
  currency: string
  // Every word a unit is written with, in every language and plural form ("den", "dny", "dní", "day", "days").
  suffixes: Record<TimeUnit, readonly string[]>
  unitText: (unit: TimeUnit, count: number) => string
}

// How each rules cell reads and writes its number: a count in its unit, a percentage or an amount.
export const rulesCodecs = ({ locale, currency, suffixes, unitText }: CodecSource) => {
  const unit = (of: TimeUnit): Codec => ({
    kind: 'whole',
    units: suffixes[of],
    parse: (text) => parseWhole(text, suffixes[of]),
    format: (value) => unitText(of, value),
  })
  const money: Codec = {
    kind: 'decimal',
    units: [currencySymbol(currency, locale), currency],
    parse: (text) => parseAmount(text, locale, currency),
    format: (minor) => formatMoney(minor, currency, locale),
  }
  const percent: Codec = {
    kind: 'decimal',
    units: ['%'],
    parse: parsePercent,
    format: (value) => formatPercent(value, locale),
  }
  return {
    minutes: unit('minutes'),
    hours: unit('hours'),
    days: unit('days'),
    count: { kind: 'whole', units: [], parse: (text: string) => parseWhole(text), format: String } satisfies Codec,
    money,
    threshold: unit,
    fee: (feeKind: FeeKind): Codec => (feeKind === 'percent' ? percent : money),
  }
}
export type RuleCodecs = ReturnType<typeof rulesCodecs>
