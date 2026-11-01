import { ImportStep } from './step.types'
import { boolCell, cell, inChunk, STAGING, verifyByCount } from './step-sql'

const FILE = 'company'

/** Design §3.3, plan P1. A row an admin already entered is adopted and stays (§5.3); the file has no id, so no ref. */
export const companyStep: ImportStep = {
  entityType: FILE,
  file: FILE,
  commit: async (tx, ctx, from, to) => ({
    updated: 0,
    refs: 0,
    inserted: await tx.$executeRawUnsafe(
      `INSERT INTO centre_company (id, centre_id, legal_name, ico, dic, address_lines, country, vat_payer, updated_at)
       SELECT r.target_id, r.centre_id, ${cell('legal_name')}, ${cell('ico')}, ${cell('dic')},
              array_remove(ARRAY[${cell('address_line_1')}, ${cell('address_line_2')}, ${cell('address_line_3')}], NULL),
              (${cell('country')})::country, coalesce(${boolCell('vat_payer')}, false), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ON CONFLICT (centre_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
    ),
  }),
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     JOIN centre_company c ON c.centre_id = r.centre_id
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.plan IN ('create', 'adopt')`,
  ),
}
