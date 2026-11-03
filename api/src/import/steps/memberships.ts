import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  dateCell,
  inChunk,
  insertRefs,
  refreshRefs,
  resolvedJoin,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'memberships'
const ENTITY = 'membership'

/**
 * The group row, `source imported`, unless a row standing already gives this group on these days (`MEMBERSHIP_GROUP_HELD`). One at a
 * time, so a second membership of the same person in one chunk sees the first's. `membership_id` makes it what a sold membership's
 * row is: `GROUP_MEMBERSHIP_MANAGED` stops staff revoking it alone, and the membership's erasure takes it along.
 */
const GROUP_ROW = `
  INSERT INTO pricing_group_membership (centre_id, group_id, customer_profile_id, source, valid_from, valid_until, membership_id, updated_at)
  SELECT m.centre_id, p.grants_group_id, m.customer_profile_id, 'imported'::group_membership_source, m.starts_on, m.ends_on, m.id, now()
  FROM product_membership m JOIN product p ON p.id = m.product_id
  WHERE m.id = $1::uuid AND NOT EXISTS (
    SELECT 1 FROM pricing_group_membership g
    WHERE g.customer_profile_id = m.customer_profile_id AND g.group_id = p.grants_group_id AND g.revoked_at IS NULL
      AND daterange(g.valid_from, g.valid_until, '[]') && daterange(m.starts_on, m.ends_on, '[]'))`

const writeCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const inserted = await tx.$executeRawUnsafe(
    `INSERT INTO product_membership (id, centre_id, product_id, customer_profile_id, starts_on, ends_on, horizon_days,
                                     free_minutes_per_period, updated_at)
     SELECT r.target_id, r.centre_id, p.id, ${resolvedTarget('customer_profile', 'customer_id', '$4')},
            ${dateCell('valid_from')}, ${dateCell('valid_until')}, p.horizon_days, p.free_minutes_per_period, now()
     FROM ${STAGING} r
     ${resolvedJoin('named_product', 'product', 'product_id', '$4')}
     JOIN product p ON p.id = named_product.id
     WHERE ${inChunk(FILE, ['create'])}`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )
  // In the file's order, as `findHeldGroups` told the report: the first row of two that overlap holds the group.
  const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT r.target_id::text AS id FROM ${STAGING} r WHERE ${inChunk(FILE, ['create'])} ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
  )
  let groupRows = 0
  for (const { id } of rows) groupRows += await tx.$executeRawUnsafe(GROUP_ROW, id)
  return inserted + groupRows
}

/**
 * New dates follow the source, on the membership and on its own group row while nothing else stands there. A renewal sold here since
 * holds the days after, so the row stays and the report has said so. `check` blocked another customer or product.
 */
const writeChanged = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const moved = await tx.$executeRawUnsafe(
    `UPDATE product_membership m SET starts_on = ${dateCell('valid_from')}, ends_on = ${dateCell('valid_until')}, updated_at = now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['update'])} AND m.id = r.target_id
       AND (m.starts_on <> ${dateCell('valid_from')} OR m.ends_on <> ${dateCell('valid_until')})`,
    ctx.batchId,
    from,
    to,
  )
  const rows = await tx.$executeRawUnsafe(
    `UPDATE pricing_group_membership g SET valid_from = m.starts_on, valid_until = m.ends_on, updated_at = now()
     FROM ${STAGING} r JOIN product_membership m ON m.id = r.target_id
     WHERE ${inChunk(FILE, ['update'])} AND g.membership_id = m.id AND g.source = 'imported' AND g.revoked_at IS NULL
       AND (g.valid_from <> m.starts_on OR g.valid_until IS DISTINCT FROM m.ends_on)
       AND NOT EXISTS (SELECT 1 FROM pricing_group_membership o
                       WHERE o.customer_profile_id = g.customer_profile_id AND o.group_id = g.group_id AND o.id <> g.id
                         AND o.revoked_at IS NULL AND daterange(o.valid_from, o.valid_until, '[]') && daterange(m.starts_on, m.ends_on, '[]'))`,
    ctx.batchId,
    from,
    to,
  )
  return moved + rows
}

/**
 * Passes design §9.5: the membership with its terms copied from the product and a group row, dates as they are. No free-time pass
 * unless the file holds one (a row of `passes`), because a period in progress has an unknown remainder.
 */
export const membershipsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await writeCreated(tx, ctx, from, to)
    const updated = await writeChanged(tx, ctx, from, to)
    const refs =
      (await insertRefs(tx, ctx, FILE, ENTITY, from, to)) + (await refreshRefs(tx, ctx, FILE, ENTITY, from, to))
    return addCounts({ inserted, updated, refs })
  },
  verify: verifyByRefs(FILE, ENTITY, 'product_membership'),
}
