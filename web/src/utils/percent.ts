export const BASIS_POINTS_PER_PERCENT = 100

// A percentage in basis points as the rules and the cancellation fees show it ("25 %", "12,5 %").
export const formatPercent = (basisPoints: number, locale: string) =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(basisPoints / BASIS_POINTS_PER_PERCENT)} %`
