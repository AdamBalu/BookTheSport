import { ImportStep } from './step.types'
import { addCounts, dateCell, inChunk, resolvedJoin, resolvedTarget, STAGING, verifyByRefs } from './step-sql'

const FILE = 'group_memberships'
const ENTITY = 'group_membership'
const PROFILE = resolvedTarget('customer_profile', 'customer_id', '$4')
const GROUP = resolvedTarget('customer_group', 'group_id', '$4')

/**
 * Design §7.6: `source imported`, dates as they are, no validity computed. `check` settled overlaps in the file and against
 * live rows, so the exclusion never has to refuse. The row's own id is a serial, so the ref is written from the row found by
 * its natural key, which also serves one adopted from what is live. A changed row can only be a new end: the key holds the
 * start, and only an imported membership follows the source.
 */
export const groupMembershipsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO pricing_group_membership (centre_id, group_id, customer_profile_id, source, valid_from, valid_until, updated_at)
       SELECT r.centre_id, ${GROUP}, ${PROFILE}, 'imported'::group_membership_source, ${dateCell('valid_from')},
              ${dateCell('valid_until')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const updated = await tx.$executeRawUnsafe(
      `UPDATE pricing_group_membership m SET valid_until = ${dateCell('valid_until')}, updated_at = now()
       FROM ${STAGING} r
       JOIN import_external_ref x ON x.source_id = $4::uuid AND x.entity_type = '${ENTITY}'::import_entity_type
         AND x.external_id = r.external_id
       WHERE ${inChunk(FILE, ['update'])} AND m.id::text = x.entity_id AND m.source = 'imported'
         AND m.valid_until IS DISTINCT FROM ${dateCell('valid_until')}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const refs = await tx.$executeRawUnsafe(
      `INSERT INTO import_external_ref (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
       SELECT r.centre_id, $4::uuid, r.batch_id, '${ENTITY}'::import_entity_type, r.external_id, m.id::text, r.checksum, now()
       FROM ${STAGING} r
       ${resolvedJoin('profile', 'customer_profile', 'customer_id', '$4')}
       ${resolvedJoin('named_group', 'customer_group', 'group_id', '$4')}
       JOIN pricing_group_membership m ON m.customer_profile_id = profile.id AND m.group_id = named_group.id
         AND m.valid_from = ${dateCell('valid_from')} AND m.revoked_at IS NULL
       WHERE ${inChunk(FILE, ['create', 'adopt'])}
       ON CONFLICT (source_id, entity_type, external_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const refreshed = await tx.$executeRawUnsafe(
      `WITH changed AS MATERIALIZED (SELECT r.external_id, r.checksum, r.batch_id FROM ${STAGING} r WHERE ${inChunk(FILE, ['update'])})
       UPDATE import_external_ref x SET checksum = r.checksum, last_batch_id = r.batch_id, updated_at = now()
       FROM changed r
       WHERE x.source_id = $4::uuid AND x.entity_type = '${ENTITY}'::import_entity_type AND x.external_id = r.external_id`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted, updated, refs: refs + refreshed })
  },
  verify: verifyByRefs(FILE, ENTITY, 'pricing_group_membership'),
}
