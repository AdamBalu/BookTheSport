import type { OrderLineKind } from '../../../generated/prisma'
import type { Quote } from '../../pricing/engine/pricing.types'

/** An order line before it is written: the order and the centre come from the order it is added to. */
export interface OrderLineDraft {
  kind: OrderLineKind
  bookingId: string | null
  addOnId: string | null
  priceListId: string | null
  priceRowId: string | null
  customerGroupId: string | null
  /** The rule of a `discount` line: a move reads it back whatever the rule's validity now (passes design §2.5). */
  discountRuleId?: string | null
  /** The quoted name of a surcharge or an add-on, so a later rename never changes a past booking; null otherwise. */
  label: string | null
  quantity: number
  unitPriceMinor: number
  amountMinor: number
  vatRateBp: number
}

/**
 * Pricing design §6.4 (the PRC-7 snapshot contract): one order line per quote line, in the quote's order. `quantity` is
 * the minutes of a per-hour line, the slots of a per-slot court-time line, 1 for a per-booking surcharge and the
 * quantity of an add-on. Pure: no Nest, no database.
 */
export function linesFromQuote(quote: Quote, bookingId: string): OrderLineDraft[] {
  return quote.lines.map((line): OrderLineDraft => {
    const none = { addOnId: null, priceListId: null, priceRowId: null, customerGroupId: null, label: null }
    const amounts = { unitPriceMinor: line.unitPriceMinor, amountMinor: line.amountMinor, vatRateBp: line.vatRateBp }
    switch (line.kind) {
      case 'court_time': {
        const slots = quote.slots.filter((s) => s.startsAt >= line.startsAt && s.startsAt < line.endsAt).length
        return {
          ...none,
          ...amounts,
          kind: 'court_time',
          bookingId,
          priceListId: line.priceListId,
          priceRowId: line.priceRowId,
          customerGroupId: line.groupId,
          quantity: line.unit === 'per_hour' ? line.minutes : slots,
        }
      }
      case 'surcharge':
        return {
          ...none,
          ...amounts,
          kind: 'surcharge',
          bookingId,
          priceListId: line.priceListId,
          label: line.name,
          quantity: line.unit === 'per_hour' && line.minutes !== null ? line.minutes : 1,
        }
      case 'add_on':
        return {
          ...none,
          ...amounts,
          kind: 'add_on',
          bookingId,
          addOnId: line.addOnId,
          label: line.name,
          quantity: line.quantity,
        }
      case 'discount':
        return {
          ...none,
          ...amounts,
          kind: 'discount',
          bookingId,
          discountRuleId: line.discountRuleId,
          label: line.name,
          quantity: 1,
        }
    }
  })
}

/**
 * The `reversal` of a price line of a moved revision (reception-calendar design §2.4): the same label, quantity, VAT
 * rate and pricing references, the unit price and amount negated. Written at the next revision, beside its lines.
 */
export function reversalOf(line: OrderLineDraft): OrderLineDraft {
  return {
    ...line,
    kind: 'reversal',
    unitPriceMinor: negate(line.unitPriceMinor),
    amountMinor: negate(line.amountMinor),
  }
}

/** Minus, without a `-0` for a free line. */
const negate = (minor: number): number => (minor === 0 ? 0 : -minor)

/**
 * The lines a booking's own price is made of (court time, surcharges, add-ons, a code's discount, the source amount of an
 * imported booking): one revision of them is the booking's price (reception-calendar design §2.4, data migration design
 * §7.3).
 */
export const PRICE_LINE_KINDS: readonly OrderLineKind[] = ['court_time', 'surcharge', 'add_on', 'discount', 'imported']

/**
 * What every reader sums for a booking's total (design §7.1): the price lines of every revision and the reversals that
 * cancel all but the current one, so Σ = the current revision's price lines. Fees are never part of it.
 */
export const TOTAL_LINE_KINDS: readonly OrderLineKind[] = [...PRICE_LINE_KINDS, 'reversal']

/**
 * The booking's current lines (design §2.4): its price lines of the highest revision, in the given order; reversals
 * and fee lines are not among them.
 */
export function currentPriceLines<T extends { kind: OrderLineKind; revision: number }>(lines: readonly T[]): T[] {
  const prices = lines.filter((line) => PRICE_LINE_KINDS.includes(line.kind))
  const revision = Math.max(0, ...prices.map((line) => line.revision))
  return prices.filter((line) => line.revision === revision)
}
