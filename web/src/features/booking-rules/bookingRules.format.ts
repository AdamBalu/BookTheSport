import { formatMoney, parseMoney } from 'src/utils/money'

import type { TFunction } from 'i18next'
import type { FeeKind, TimeUnit } from 'src/api/model'

const BASIS_POINTS_PER_PERCENT = 100
// A percentage fee is in basis points, at most 100 %.
export const PERCENT_MAX = 10_000
const MINUTES: Record<TimeUnit, number> = { minutes: 1, hours: 60, days: 1440 }
const WHOLE = /^\s*(\d{1,6})(?:\s*\p{L}*\.?)?\s*$/u
const PERCENT = /^\s*(\d{1,6})(?:[.,](\d{1,2}))?\s*%?\s*$/

// A whole number as typed into a cell, with or without its unit ("15", "15 min", "90 dní"); null otherwise.
export const parseWhole = (text: string) => {
  const match = WHOLE.exec(text)
  return match ? Number(match[1]) : null
}

// A percentage as typed ("25", "25 %", "12,5 %") in basis points; null otherwise.
export const parsePercent = (text: string) => {
  const match = PERCENT.exec(text)
  if (!match) return null
  return Number(match[1]) * BASIS_POINTS_PER_PERCENT + Number((match[2] ?? '').padEnd(2, '0'))
}

const groupSeparator = (locale: string) =>
  new Intl.NumberFormat(locale).formatToParts(1000).find((part) => part.type === 'group')?.value ?? ''

// An amount as typed or as shown ("1000", "1 000 Kč", "CZK 1,000") in minor units; null otherwise.
export const parseAmount = (text: string, locale: string) => {
  const group = groupSeparator(locale)
  const bare = (group ? text.split(group).join('') : text).replace(/[^\d.,]/g, '')
  return bare === '' ? null : parseMoney(bare)
}

const formatPercent = (basisPoints: number, locale: string) =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(basisPoints / BASIS_POINTS_PER_PERCENT)} %`

// A fee cell: a percentage of the booking, or an amount in the centre currency.
export const feeCodec = (feeKind: FeeKind, locale: string, currency: string) =>
  feeKind === 'percent'
    ? { parse: parsePercent, format: (value: number) => formatPercent(value, locale) }
    : {
        parse: (text: string) => parseAmount(text, locale),
        format: (value: number) => formatMoney(value, currency, locale),
      }

// A threshold cell in its own unit ("24 h", "90 min", "2 dny").
export const thresholdCodec = (unit: TimeUnit, t: TFunction) => ({
  parse: parseWhole,
  format: (value: number) => t(`bookingRules.unit.${unit}`, { count: value }),
})

export const thresholdMinutes = (beforeStart: number, unit: TimeUnit) => beforeStart * MINUTES[unit]
