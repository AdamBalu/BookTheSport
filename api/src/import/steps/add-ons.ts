import { ImportStep } from './step.types'
import {
  addCounts,
  boolCell,
  cell,
  inChunk,
  insertRefs,
  intCell,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'add_ons'
const ENTITY = 'add_on'

/** Design §14: archived until reviewed, like the activity it belongs to. */
export const addOnsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_add_on (id, centre_id, activity_id, name, price_minor, unit, online_enabled, sort_order, vat_rate_bp,
                                     archived_at, updated_at)
       SELECT r.target_id, r.centre_id, ${resolvedTarget('activity', 'activity_id', '$4')}, ${cell('name')}, ${intCell('price')},
              (${cell('unit')})::charge_unit, coalesce(${boolCell('online_enabled')}, true), coalesce(${intCell('sort_order')}, r.seq),
              ${intCell('vat_bp')}, now(), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'catalogue_add_on'),
}
