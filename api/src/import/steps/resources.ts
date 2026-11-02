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

const FILE = 'resources'
const ENTITY = 'resource'

/**
 * Design §3.3, §3.4: a court per id, a link per row. A created court lands archived, as does a retired one (the go-live gate
 * refuses a future booking on an archived court). An adopted court keeps the links the admin gave it: the file merely maps
 * an old id onto it.
 */
export const resourcesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  wholeFile: true,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_resource (id, centre_id, name, sort_order, surface, surface_name, indoor, floodlights,
                                       season_start_mmdd, season_end_mmdd, archived_at, updated_at)
       SELECT DISTINCT ON (r.target_id) r.target_id, r.centre_id, ${cell('name')}, coalesce(${intCell('sort_order')}, r.seq),
              (${cell('_surface')})::court_surface, ${cell('_surface_name')}, coalesce(${boolCell('indoor')}, false),
              coalesce(${boolCell('floodlights')}, false),
              ${intCell('season_start')}, ${intCell('season_end')}, now(), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ORDER BY r.target_id, r.seq`,
      ctx.batchId,
      from,
      to,
    )
    const links = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_resource_activity (centre_id, resource_id, activity_id, updated_at)
       SELECT r.centre_id, r.target_id, ${resolvedTarget('activity', 'activity_id', '$4')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ON CONFLICT (centre_id, resource_id, activity_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted: inserted + links, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'catalogue_resource'),
}
