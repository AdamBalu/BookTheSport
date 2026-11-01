import { notSavedByStaff } from '../check/cross-row.sql'
import { ImportStep } from './step.types'
import { addCounts, cell, inChunk, insertRefs, intCell, STAGING, verifyByRefs } from './step-sql'

const FILE = 'number_series'
const ENTITY = 'number_series'

/**
 * Design §7.6, plan P1. Every centre starts with its three series, so a file's row is nearly always adopted. A series that
 * has issued nothing and no admin has touched takes the file's pattern, year and start, or the first document here would
 * restart the old system's numbering. `nextNumber` only goes up, as the trigger demands; closing it above the highest
 * imported number is the closing stage's, with the documents (I15).
 */
export const numberSeriesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO billing_number_series (id, centre_id, kind, pattern, year, start_number, next_number, updated_at)
       SELECT r.target_id, r.centre_id, (${cell('kind')})::billing_document_kind, ${cell('pattern')}, ${intCell('year')},
              ${intCell('start_number')}, ${intCell('start_number')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    const updated = await tx.$executeRawUnsafe(
      `UPDATE billing_number_series s
       SET pattern = ${cell('pattern')}, year = ${intCell('year')}, start_number = ${intCell('start_number')},
           next_number = GREATEST(s.next_number, ${intCell('start_number')}), updated_at = now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['adopt'])} AND s.id = r.target_id AND ${notSavedByStaff('s')}
         AND NOT EXISTS (SELECT 1 FROM billing_document d WHERE d.number_series_id = s.id)
         AND (s.pattern, s.year, s.start_number) IS DISTINCT FROM (${cell('pattern')}, ${intCell('year')}, ${intCell('start_number')})`,
      ctx.batchId,
      from,
      to,
    )
    return addCounts({ inserted, updated, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'billing_number_series'),
}
