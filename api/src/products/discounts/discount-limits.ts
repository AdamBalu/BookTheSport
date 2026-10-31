import { LocalDate } from '../../catalogue/availability/local-time'
import { CodeReasonEnum } from '../codes/codes.enum'

/** What decides whether a right code can be used now (passes design §2.5). Dates local to the centre. */
export interface DiscountLimitFacts {
  archived: boolean
  validFrom: LocalDate | null
  validTo: LocalDate | null
  /** null: any activity. */
  activityId: string | null
  maxUses: number | null
  maxUsesPerCustomer: number | null
  uses: number
  usesByCustomer: number
}

/**
 * Why this code can't be used now, or null. A code not started yet reads as `not_valid`: the customer can do nothing with
 * it yet, and "expired" would be untrue. `activityId` null: the desk's check names no activity.
 */
export function discountRefusalOf(
  facts: DiscountLimitFacts,
  ctx: { today: LocalDate; activityId: string | null },
): CodeReasonEnum | null {
  if (facts.archived) return CodeReasonEnum.EXPIRED
  if (facts.validTo !== null && ctx.today > facts.validTo) return CodeReasonEnum.EXPIRED
  if (facts.validFrom !== null && ctx.today < facts.validFrom) return CodeReasonEnum.NOT_VALID
  if (ctx.activityId !== null && facts.activityId !== null && facts.activityId !== ctx.activityId)
    return CodeReasonEnum.NOT_FOR_ACTIVITY
  if (facts.maxUses !== null && facts.uses >= facts.maxUses) return CodeReasonEnum.USED_UP
  if (facts.maxUsesPerCustomer !== null && facts.usesByCustomer >= facts.maxUsesPerCustomer)
    return CodeReasonEnum.USED_UP
  return null
}
