/** The smallest sum a drawer can hand over, in minor units (payments design §2.11): no coins below a crown in CZK. */
const CASH_ROUNDING_UNIT = { CZK: 100, EUR: 1 } as const

export type CashCurrency = keyof typeof CASH_ROUNDING_UNIT

export function cashRoundingUnit(currency: CashCurrency): number {
  return CASH_ROUNDING_UNIT[currency]
}

/**
 * A sum as the drawer takes it, half up (payments design §2.11). `roundingMinor` is the signed difference, the rounded
 * sum minus what the order is owed, which the posting puts on `cash_rounding`. Pure: no Nest, no Prisma.
 */
export function roundCash(amountMinor: number, currency: CashCurrency): { amountMinor: number; roundingMinor: number } {
  const unit = cashRoundingUnit(currency)
  const rounded = Math.floor((amountMinor + unit / 2) / unit) * unit
  return { amountMinor: rounded, roundingMinor: rounded - amountMinor }
}
