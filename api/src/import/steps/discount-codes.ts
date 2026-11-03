import { ImportStep } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  insertRefs,
  intCell,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'discount_codes'
const ENTITY = 'discount_code'

/**
 * Passes design §9.5: a rule and its code, one to one. The code keeps the source's own string, a short one with a report warning:
 * VOU-3 governs what we generate. No redemption comes along, so `maxUses` is what is left: "reduced by what was used" (§14), and
 * 0 is a code used up. It lands live, unlike a product: someone holds it on paper and may come with it on the first morning.
 */
export const discountCodesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const rules = await tx.$executeRawUnsafe(
      `INSERT INTO pricing_discount_rule (id, centre_id, activity_id, kind, value, valid_from, valid_to, updated_at)
       SELECT r.target_id, r.centre_id, ${resolvedTarget('activity', 'activity_id', '$4')},
              CASE WHEN ${cell('percent_bp')} IS NOT NULL THEN 'percent' ELSE 'amount' END::discount_kind,
              coalesce(${intCell('percent_bp')}, ${intCell('amount')}), ${dateCell('valid_from')}, ${dateCell('valid_to')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const codes = await tx.$executeRawUnsafe(
      `INSERT INTO product_discount_code (id, centre_id, discount_rule_id, code, valid_from, valid_to, max_uses,
                                          max_uses_per_customer, updated_at)
       SELECT r.target_id, r.centre_id, r.target_id, ${cell('code')}, ${dateCell('valid_from')}, ${dateCell('valid_to')},
              ${intCell('uses_remaining')}, ${intCell('uses_per_customer')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    return addCounts({ inserted: rules + codes, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'product_discount_code'),
}
