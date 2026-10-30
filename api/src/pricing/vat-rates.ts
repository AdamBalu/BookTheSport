import { Currency } from '../../generated/prisma'

/**
 * The curated VAT rates per centre currency, in basis points (pricing design §2.3, ADR-0043 draft): CZK 21 %, 12 %, 0 %;
 * EUR (Slovak rates from 2025) 23 %, 19 %, 5 %, 0 %. A price list picks one; which applies is the centre's choice, and
 * a non-payer picks 0 %. No rate is preselected.
 */
export const VAT_RATES_BP: Readonly<Record<Currency, readonly number[]>> = {
  [Currency.CZK]: [2100, 1200, 0],
  [Currency.EUR]: [2300, 1900, 500, 0],
}

/** Whether `rateBp` is one of the curated rates of `currency` (else 400 `INVALID_VAT_RATE`). */
export const isVatRateOf = (currency: Currency, rateBp: number): boolean => VAT_RATES_BP[currency].includes(rateBp)
