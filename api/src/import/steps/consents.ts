import { ImportStep } from './step.types'
import { addCounts, cell, inChunk, instantCell, resolvedJoin, resolvedTarget, STAGING, verifyByCount } from './step-sql'

const FILE = 'consents'

/**
 * Design §10.3: dated consents only (`check` drops the rest), `source imported`, with the original date and this batch. No
 * `termsVersion`, so terms accepted then are not the new terms. The file has no id: a consent is its customer, kind and
 * date, so a re-run, or one person's two source rows, write it once.
 */
export const consentsStep: ImportStep = {
  entityType: 'consent',
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO customer_consent (centre_id, customer_profile_id, kind, granted, source, given_at, import_batch_id, updated_at)
       SELECT DISTINCT ON (c.profile, c.kind, c.given_at) r.centre_id, c.profile, c.kind, (r.normalized->>'granted')::boolean,
              'imported'::consent_source, c.given_at, r.batch_id, now()
       FROM ${STAGING} r
       CROSS JOIN LATERAL (SELECT ${resolvedTarget('customer_profile', 'customer_id', '$4')} AS profile,
                                  (${cell('kind')})::consent_kind AS kind, ${instantCell('given_at')} AS given_at) c
       WHERE ${inChunk(FILE, ['create'])}
         AND NOT EXISTS (SELECT 1 FROM customer_consent o
                         WHERE o.customer_profile_id = c.profile AND o.kind = c.kind AND o.given_at = c.given_at
                           AND o.source = 'imported')
       ORDER BY c.profile, c.kind, c.given_at, r.seq`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted })
  },
  // A row that should be here against a consent that is: the file has no id, so its key is what a row is found by.
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     ${resolvedJoin('profile', 'customer_profile', 'customer_id', '$2')}
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.plan IN ('create', 'unchanged') AND EXISTS (
       SELECT 1 FROM customer_consent o
       WHERE o.customer_profile_id = profile.id
         AND o.kind::text = ${cell('kind')} AND o.given_at = ${instantCell('given_at')} AND o.source = 'imported')`,
    (ctx) => [ctx.sourceId],
  ),
}
