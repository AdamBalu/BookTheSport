/**
 * Integer money (pricing design §2.5, §6.3, ADR-0043 draft): minor units of the centre currency, one half-up rounding
 * per line, VAT once per rate from the summed gross. Payments' receipts reuse `vatBreakdown`.
 */
import type { VatAmount } from './pricing.types'

const BP = 10_000

/**
 * `n / d` rounded half up, in integers: `floor((2n + d) / (2d))`. `n ≥ 0`; the pricing limits keep every product below
 * 2^53 (10 000 000 × 480 × 20).
 */
export function roundHalfUp(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(d) || d <= 0)
    throw new Error(`roundHalfUp needs safe integers n ≥ 0 and d > 0, got ${String(n)} / ${String(d)}.`)
  return Math.floor((2 * n + d) / (2 * d))
}

/** The VAT contained in VAT-inclusive lines, per rate (highest rate first): `round(gross × rate / (1 + rate))`. */
export function vatBreakdown(lines: readonly { amountMinor: number; vatRateBp: number }[]): VatAmount[] {
  const gross = new Map<number, number>()
  for (const line of lines) gross.set(line.vatRateBp, (gross.get(line.vatRateBp) ?? 0) + line.amountMinor)
  return [...gross.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rateBp, grossMinor]) => ({ rateBp, grossMinor, vatMinor: roundHalfUp(grossMinor * rateBp, BP + rateBp) }))
}
