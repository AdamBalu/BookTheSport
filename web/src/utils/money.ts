export const MINOR_PER_MAJOR = 100
const AMOUNT_PATTERN = /^(\d{1,9})(?:[.,](\d{1,2}))?$/
const AMOUNT_SHAPE = /^\d+(?:[.,]\d{1,2})?$/

export type AmountIssue = 'empty' | 'malformed' | 'zero' | 'tooLarge'

// A price in minor units (NFR-9) in the centre currency: whole amounts without decimals ("80 Kč"), else two.
export const formatMoney = (minor: number, currency: string, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % MINOR_PER_MAJOR === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / MINOR_PER_MAJOR)

// The currency's sign as the locale writes it ("Kč", "€"), for the unit at the end of a price field.
export const currencySymbol = (currency: string, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value ?? currency

// What a computed price rounds to, in minor units: prices in CZK are whole koruna, in EUR whole cents.
export const priceRoundingStep = (currency: string) => (currency === 'CZK' ? MINOR_PER_MAJOR : 1)

// An amount typed as "50", "12,50" or "12.5" in minor units; null when it is not a non-negative amount.
export const parseMoney = (text: string) => {
  const match = AMOUNT_PATTERN.exec(text.trim().replace(/\s/g, ''))
  if (!match) return null
  const fraction = (match[2] ?? '').padEnd(2, '0')
  return Number(match[1]) * MINOR_PER_MAJOR + Number(fraction)
}

// What is wrong with an amount typed into a field that stops at `maxMinor`, or null when nothing is. A number too long
// for `parseMoney` is well formed, just too large.
export const amountIssue = (text: string, maxMinor: number): AmountIssue | null => {
  const bare = text.replace(/\s/g, '')
  if (bare === '') return 'empty'
  if (!AMOUNT_SHAPE.test(bare)) return 'malformed'
  const minor = parseMoney(bare)
  if (minor === null || minor > maxMinor) return 'tooLarge'
  return minor === 0 ? 'zero' : null
}

// The amount as the price field shows it again: "50", or "12,50" with the locale's decimal sign.
export const moneyInput = (minor: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: minor % MINOR_PER_MAJOR === 0 ? 0 : 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(minor / MINOR_PER_MAJOR)
