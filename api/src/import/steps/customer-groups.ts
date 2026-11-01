import { ImportStep } from './step.types'
import { addCounts, boolCell, cell, dateCell, inChunk, insertRefs, intCell, STAGING, verifyByRefs } from './step-sql'

const FILE = 'customer_groups'
const ENTITY = 'customer_group'

/** Design §3.4 (Choice 18): a created group lands archived. A centre's default group is never created: `check` refuses it. */
export const customerGroupsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO pricing_customer_group (id, centre_id, name, sort_order, join_rule, validity_kind, valid_until_date,
                                           valid_until_mmdd, validity_months, pay_later_allowed, max_courts_at_once,
                                           archived_at, updated_at)
       SELECT r.target_id, r.centre_id, ${cell('name')}, coalesce(${intCell('sort_order')}, r.seq),
              coalesce(${cell('join_rule')}, 'manual')::group_join_rule,
              coalesce(${cell('validity_kind')}, 'permanent')::group_validity_kind, ${dateCell('valid_until_date')},
              ${intCell('valid_until_month_day')}, ${intCell('validity_months')},
              coalesce(${boolCell('pay_later_allowed')}, false), ${intCell('max_courts_at_once')}, now(), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'pricing_customer_group'),
}
