import type { DiscountInput } from '../../pricing/engine/pricing.types'

const PERCENT_BP = 100

/** A rule as the engine needs it (passes design §2.5). */
export interface DiscountRuleFacts {
  id: string
  kind: 'percent' | 'amount'
  value: number
  stackable: boolean
}

/**
 * What a checkout shows beside the web's word for a discount: "20 %", or null for an amount, whose figure stands beside
 * it anyway. Never the code: this reaches an order line and the pricing trace.
 */
export const discountLabelOf = (rule: Pick<DiscountRuleFacts, 'kind' | 'value'>): string | null =>
  rule.kind === 'percent' ? `${String(rule.value / PERCENT_BP).replace('.', ',')} %` : null

const inputOf = (rule: DiscountRuleFacts, value: number): DiscountInput => ({
  id: rule.id,
  kind: rule.kind,
  value,
  stackable: rule.stackable,
  appliesTo: 'court_time',
  name: discountLabelOf(rule),
})

/**
 * Each court's share of a code, in the given (display) order: a percent applies per court; an amount is one sum for the
 * order, each court taking what its court time can from what is left. null: nothing left for that court.
 */
export function discountInputsFor(
  rule: DiscountRuleFacts,
  courts: readonly { courtTimeMinor: number }[],
): (DiscountInput | null)[] {
  if (rule.kind === 'percent') return courts.map(() => inputOf(rule, rule.value))
  let left = rule.value
  return courts.map(({ courtTimeMinor }) => {
    const share = Math.min(left, courtTimeMinor)
    left -= share
    return share === 0 ? null : inputOf(rule, share)
  })
}

/**
 * What a move prices with: the rule the current lines name, whatever its validity now (XC-26). A percent is applied
 * again; an amount keeps its absolute value, which the engine caps by the new court time. null without a discount.
 */
export function keptDiscountOf(
  lines: readonly {
    kind: string
    label: string | null
    amountMinor: number
    discountRule: DiscountRuleFacts | null
  }[],
): DiscountInput | null {
  const discounts = lines.filter((line) => line.kind === 'discount')
  const rule = discounts[0]?.discountRule
  if (!rule) return null
  const kept = discounts.reduce((total, line) => total - line.amountMinor, 0)
  return inputOf(rule, rule.kind === 'percent' ? rule.value : kept)
}
