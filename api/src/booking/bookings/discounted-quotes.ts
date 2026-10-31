import type { DiscountInput, Quote } from '../../pricing/engine/pricing.types'
import { discountInputsFor, DiscountRuleFacts } from '../../products/discounts/discount-inputs'

const courtTimeOf = (quote: Quote): number =>
  quote.lines.reduce((total, line) => (line.kind === 'court_time' ? total + line.amountMinor : total), 0)

/**
 * One quote per court in the given (display) order, each with its share of a code's rule (passes design §2.5). What an
 * amount leaves for a court depends on the court time before it, so with a code the courts are priced twice; without one
 * this is one plain pass. One at a time: they share the request's transaction.
 */
export async function quoteDiscounted<C>(
  courts: readonly C[],
  rule: DiscountRuleFacts | null,
  quoteOf: (court: C, discount: DiscountInput | null) => Promise<Quote>,
): Promise<Quote[]> {
  const plain: Quote[] = []
  for (const court of courts) plain.push(await quoteOf(court, null))
  if (rule === null) return plain
  const shares = discountInputsFor(
    rule,
    plain.map((quote) => ({ courtTimeMinor: courtTimeOf(quote) })),
  )
  const discounted: Quote[] = []
  for (const [i, court] of courts.entries()) discounted.push(await quoteOf(court, shares[i] ?? null))
  return discounted
}
