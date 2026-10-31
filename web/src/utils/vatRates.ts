const BP_PER_WHOLE = 10_000

// The curated VAT rates of the centre currency (api `vat-rates.ts`, D7); no rate is preselected.
const VAT_RATES_BP: Record<string, readonly number[]> = { CZK: [2100, 1200, 0], EUR: [2300, 1900, 500, 0] }

export const vatRatesOf = (currency: string) => VAT_RATES_BP[currency] ?? []

export const formatVatRate = (rateBp: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(rateBp / BP_PER_WHOLE)
