import { ImportStep } from './step.types'
import { addCounts, cell, inChunk, insertRefs, intCell, resolvedTarget, STAGING, verifyByRefs } from './step-sql'

const FILE = 'benefit_providers'
const ENTITY = 'benefit_provider'

/** Design §3.3: a provider per id, a coverage per row. It lands turned off, and offers nothing until the admin turns it on. */
export const benefitProvidersStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  wholeFile: true,
  commit: async (tx, ctx, from, to) => {
    const providers = await tx.$executeRawUnsafe(
      `INSERT INTO benefit_provider (id, centre_id, name, mark, enabled, updated_at)
       SELECT DISTINCT ON (r.target_id) r.target_id, r.centre_id, ${cell('name')}, ${cell('mark')}, false, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ORDER BY r.target_id, r.seq`,
      ctx.batchId,
      from,
      to,
    )
    const coverage = await tx.$executeRawUnsafe(
      `INSERT INTO benefit_coverage (centre_id, provider_id, activity_id, minutes_per_card, updated_at)
       SELECT r.centre_id, r.target_id, ${resolvedTarget('activity', 'activity_id', '$4')}, ${intCell('minutes_per_card')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ON CONFLICT (centre_id, provider_id, activity_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted: providers + coverage, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'benefit_provider'),
}
