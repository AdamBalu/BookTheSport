import { ActorKind, PassUseKind } from '../../../generated/prisma'
import { openingHoldingPosting, postOpening } from '../../sales/ledger/opening-postings'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  dateCell,
  inChunk,
  insertRefs,
  intCell,
  refreshRefs,
  resolvedJoin,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'passes'
const ENTITY = 'pass'
const FIRST_SEQ = 0
const LAST_SEQ = 2_147_483_647
/** G1: joined, never matched on its subquery, which under RLS read the whole table once per row (`resolvedJoin`). */
const ACTIVITY_JOIN = resolvedJoin('named_activity', 'activity', 'activity_id', '$4')
const ACTIVITY = 'named_activity.id'
const REMAINING = intCell('uses_remaining')
const VALUE = `coalesce(${intCell('value_per_use')}, 0)`
const MINUTES = `coalesce(${intCell('minutes_per_use')}, (SELECT a.min_minutes FROM catalogue_activity a WHERE a.id = ${ACTIVITY}))`

const opening = (allowanceId: string, centreId: string, delta: number) => ({
  centreId,
  allowanceId,
  actorKind: ActorKind.import,
  kind: PassUseKind.opening_balance,
  delta,
})

/**
 * Design §7.6: an allowance per row, with `-(total − remaining)` as its opening use when the total is known, else granted = remaining.
 * Passes design §9.5: with a value, Dr `migration_equity`, Cr `pass` for remaining × value, so a later use behaves as a sold one's;
 * with none, no account, and a use earns the booking nothing (E16). One id's rows may fall in two chunks, and a batch checked again after
 * a failure starts from the top, so the opening is written only for an allowance this statement really created, and the ref (below)
 * only with the id's last row.
 */
const writeCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const passes = await tx.$executeRawUnsafe(
    `INSERT INTO product_pass (id, centre_id, product_id, holder_profile_id, valid_from, valid_until, updated_at)
     SELECT DISTINCT ON (r.target_id) r.target_id, r.centre_id, ${resolvedTarget('product', 'product_id', '$4')},
            ${resolvedTarget('customer_profile', 'customer_id', '$4')}, ${dateCell('valid_from')}, ${dateCell('valid_until')}, now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])}
     ORDER BY r.target_id, r.seq
     ON CONFLICT (id) DO NOTHING`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )
  const allowances = await tx.$queryRawUnsafe<{ id: string; passId: string; used: number; minor: number }[]>(
    `WITH rows AS (
       SELECT r.target_id AS pass_id, r.centre_id, ${ACTIVITY} AS activity_id, coalesce(${intCell('uses_total')}, ${REMAINING}) AS granted,
              ${REMAINING} AS remaining, ${MINUTES} AS minutes, ${VALUE} AS value
       FROM ${STAGING} r
       ${ACTIVITY_JOIN}
       WHERE ${inChunk(FILE, ['create'])}),
     made AS (
       INSERT INTO product_pass_allowance (id, centre_id, pass_id, activity_id, uses_granted, minutes_per_use, value_per_use_minor, updated_at)
       SELECT gen_random_uuid(), centre_id, pass_id, activity_id, granted, minutes, value, now() FROM rows
       ON CONFLICT (centre_id, pass_id, activity_id) DO NOTHING
       RETURNING id, pass_id, activity_id)
     SELECT m.id::text AS id, m.pass_id::text AS "passId", (w.granted - w.remaining)::int AS used,
            (w.remaining * w.value)::int AS minor
     FROM made m JOIN rows w ON w.pass_id = m.pass_id AND w.activity_id = m.activity_id
     ORDER BY m.id`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )
  let posted = 0
  for (const { id, passId, used, minor } of allowances) {
    if (used > 0) await tx.passUse.create({ data: opening(id, ctx.centreId, 0 - used) })
    if (minor > 0) {
      await postOpening(tx, openingHoldingPosting({ kind: ENTITY, passId }, minor, ctx.cutoverAt))
      posted += 1
    }
  }
  return passes + allowances.length + posted
}

interface ChangedAllowance {
  id: string
  passId: string
  remaining: number
  opened: number
  minutes: number
  value: number
  voided: boolean
  moved: boolean
}

const CHANGED_ALLOWANCES = `
  SELECT l.id::text AS id, l.pass_id::text AS "passId", ${REMAINING} AS remaining,
         (l.uses_granted + coalesce((SELECT sum(u.delta) FROM product_pass_use u
                                     WHERE u.allowance_id = l.id AND u.kind = 'opening_balance'), 0))::int AS opened,
         ${MINUTES} AS minutes, ${VALUE} AS value, p.voided_at IS NOT NULL AS voided,
         EXISTS (SELECT 1 FROM product_pass_use u JOIN product_pass_allowance o ON o.id = u.allowance_id
                 WHERE o.pass_id = l.pass_id AND u.kind <> 'opening_balance')
         OR EXISTS (SELECT 1 FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                    JOIN ledger_account a ON a.id = e.account_id
                    WHERE a.kind = 'pass' AND a.pass_id = l.pass_id AND t.kind <> 'opening_balance') AS moved
  FROM ${STAGING} r
  ${ACTIVITY_JOIN}
  JOIN product_pass p ON p.id = r.target_id
  JOIN product_pass_allowance l ON l.pass_id = p.id AND l.activity_id = ${ACTIVITY}
  WHERE ${inChunk(FILE, ['update'])}
  ORDER BY l.id`

/** What the rows of each changed pass say it should hold, against Σ its opening entries. */
const VALUE_DELTAS = `
  SELECT p.id::text AS "passId", (w.wanted - coalesce((
           SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
           JOIN ledger_account a ON a.id = e.account_id
           WHERE a.kind = 'pass' AND a.pass_id = p.id AND t.kind = 'opening_balance'), 0))::int AS delta
  FROM (SELECT r.target_id AS pass, sum(${REMAINING} * ${VALUE}) AS wanted FROM ${STAGING} r
        WHERE ${inChunk(FILE, ['update'])} GROUP BY 1) w
  JOIN product_pass p ON p.id = w.pass
  ORDER BY p.id`

/**
 * Design §5.3, §7.2, §7.6: the difference, as an `opening_balance` `PassUse` per allowance and a second `opening_balance` entry on the
 * account, in one transaction before any chunk, because one pass's rows may span chunks. Both are read from what the opening wrote,
 * so a repeat and a resume post nothing. `check` blocked what may not move; a use since then fails the run, and the next `check` says
 * so by row. A date, a length and a value follow while the figures stay, as they say nothing about what was used.
 */
const postDeltas = async (tx: TenantTx, ctx: StepContext): Promise<{ inserted: number; updated: number }> => {
  const params = [ctx.batchId, FIRST_SEQ, LAST_SEQ, ctx.sourceId] as const
  const allowances = await tx.$queryRawUnsafe<ChangedAllowance[]>(CHANGED_ALLOWANCES, ...params)
  const moved = new Set(allowances.filter((row) => row.moved || row.voided).map((row) => row.passId))
  const values = await tx.$queryRawUnsafe<{ passId: string; delta: number }[]>(
    VALUE_DELTAS,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
  )
  let inserted = 0
  for (const { id, passId, remaining, opened } of allowances) {
    const delta = remaining - opened
    if (delta === 0) continue
    if (moved.has(passId)) throw new Error('A pass changed in the old system holds more than its opening.')
    await tx.passUse.create({ data: opening(id, ctx.centreId, delta) })
    await tx.passAllowance.update({ where: { id }, data: { version: { increment: 1 } } })
    inserted += 1
  }
  for (const { passId, delta } of values) {
    if (delta === 0) continue
    if (moved.has(passId)) throw new Error('A pass changed in the old system holds more than its opening.')
    await postOpening(tx, openingHoldingPosting({ kind: ENTITY, passId }, delta, ctx.cutoverAt))
    inserted += 1
  }
  const terms = await tx.$executeRawUnsafe(
    `UPDATE product_pass_allowance l SET minutes_per_use = ${MINUTES}, value_per_use_minor = ${VALUE}, updated_at = now()
     FROM ${STAGING} r
     ${ACTIVITY_JOIN}
     WHERE ${inChunk(FILE, ['update'])} AND l.pass_id = r.target_id AND l.activity_id = ${ACTIVITY}
       AND (l.minutes_per_use <> ${MINUTES} OR l.value_per_use_minor <> ${VALUE})`,
    ...params,
  )
  const dates = await tx.$executeRawUnsafe(
    `UPDATE product_pass p SET valid_from = ${dateCell('valid_from')}, valid_until = ${dateCell('valid_until')}, updated_at = now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['update'])} AND p.id = r.target_id
       AND (p.valid_from <> ${dateCell('valid_from')} OR p.valid_until IS DISTINCT FROM ${dateCell('valid_until')})`,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
  )
  return { inserted, updated: terms + dates }
}

/** A ref says the whole pass is here: the next `check` reads it as unchanged and writes no missing allowance. */
const ONLY_LAST_ROW = `AND NOT EXISTS (SELECT 1 FROM ${STAGING} l
  WHERE l.batch_id = r.batch_id AND l.file = r.file AND l.external_id = r.external_id AND l.seq > $3)`

/**
 * Passes design §9.5, data migration design §7.6: no `orderLineId`, so its void refunds nothing (§8.4): the old system took the
 * money. The ref names the pass, which is what an erasure reaches (`OWNED_ROWS`).
 */
export const passesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  prepare: async (tx, ctx) => {
    const { inserted, updated } = await postDeltas(tx, ctx)
    const refs = await refreshRefs(tx, ctx, FILE, ENTITY, FIRST_SEQ, LAST_SEQ)
    return addCounts({ inserted, updated, refs })
  },
  commit: async (tx, ctx, from, to) => {
    const inserted = await writeCreated(tx, ctx, from, to)
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to, ONLY_LAST_ROW) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'product_pass'),
}
