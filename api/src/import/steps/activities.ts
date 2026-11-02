import { ImportStep } from './step.types'
import {
  addCounts,
  boolCell,
  cell,
  inChunk,
  insertRefs,
  intArrayCell,
  intCell,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'activities'
const ENTITY = 'activity'

/** Design §3.4 (Choice 18): a created activity lands archived, for the admin to review and restore in `prelive`. */
export const activitiesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_activity (id, centre_id, name, sort_order, slot_minutes, min_minutes, max_minutes, offered_minutes,
                                       horizon_days, pay_later_allowed, sport_preset, custom_racket, archived_at, updated_at)
       SELECT r.target_id, r.centre_id, ${cell('name')}, coalesce(${intCell('sort_order')}, r.seq), ${intCell('slot_minutes')},
              ${intCell('min_minutes')}, ${intCell('max_minutes')}, ${intArrayCell('offered_minutes')}, ${intCell('horizon_days')},
              coalesce(${boolCell('pay_later_allowed')}, false), (${cell('_sport_preset')})::sport_preset,
              coalesce(${boolCell('_custom_racket')}, false), now(), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'catalogue_activity'),
}
