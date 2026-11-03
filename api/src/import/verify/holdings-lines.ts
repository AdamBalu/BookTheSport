import { STAGING } from '../check/cross-row.sql'
import { TenantTx } from '../db/import-db.service'
import { VerifyLine } from '../report/sheets'
import { StepContext } from '../steps/step.types'
import { cell, resolvedTarget } from '../steps/step-sql'

const LOADS = `r.plan IN ('create', 'adopt', 'update', 'unchanged')`

/** One money file against the opening entries it should have written, all in minor units. */
export interface OpeningTotals {
  /** Σ the file, an erased person's rows included: what the old system said. */
  source: bigint
  erased: bigint
  /** Σ the rows that load, less any this batch can't compare. */
  expected: bigint
  /** Σ the opening entries of those rows. */
  found: bigint
  /** How many accounts or due parts hold another sum than their rows. */
  wrong: number
  /** Σ the opening entries of the whole centre, whichever batch wrote them. */
  allOpened: bigint
}

/**
 * Design §7.2, §8.4: each voucher, by its opening entries: a spend since moves its balance, not those. One this source adopted that
 * was sold here, or that another source opened too, can't be compared: it stays out of both sides, and the identity takes its entries
 * as they stand. A voucher names nobody, so nothing here is ever erased.
 */
export const voucherTotals = async (tx: TenantTx, ctx: StepContext): Promise<OpeningTotals> => {
  const remaining = `(${cell('remaining_value')})::bigint`
  const opening = `coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                             JOIN ledger_account a ON a.id = e.account_id
                             WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = l.voucher AND t.kind = 'opening_balance'), 0)`
  const [row] = await tx.$queryRawUnsafe<[OpeningTotals]>(
    `WITH rows AS (
       SELECT r.plan, ${remaining} AS minor, x.entity_id::uuid AS voucher
       FROM ${STAGING} r
       LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'gift_voucher'::import_entity_type
         AND x.external_id = r.external_id
       WHERE r.batch_id = $1::uuid AND r.file = 'gift_vouchers' AND ${remaining} IS NOT NULL),
     loads AS (SELECT * FROM rows r WHERE ${LOADS}),
     partial AS (
       SELECT l.voucher, l.minor FROM loads l
       WHERE EXISTS (SELECT 1 FROM product_gift_voucher v WHERE v.id = l.voucher AND v.order_line_id IS NOT NULL)
          OR EXISTS (SELECT 1 FROM import_external_ref y
                     WHERE y.entity_id = l.voucher::text AND y.entity_type = 'gift_voucher'::import_entity_type
                       AND y.source_id <> $2::uuid)),
     whole AS (
       SELECT l.minor AS wanted, ${opening} AS found FROM loads l
       WHERE l.voucher IS NULL OR l.voucher NOT IN (SELECT voucher FROM partial))
     SELECT coalesce((SELECT sum(minor) FROM rows), 0)::bigint AS source,
            0::bigint AS erased,
            (coalesce((SELECT sum(minor) FROM loads), 0) - coalesce((SELECT sum(minor) FROM partial), 0))::bigint AS expected,
            coalesce((SELECT sum(found) FROM whole), 0)::bigint AS found,
            (SELECT count(*)::int FROM whole WHERE wanted <> found) AS wrong,
            coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                      JOIN ledger_transaction t ON t.id = e.transaction_id
                      WHERE a.kind = 'gift_voucher' AND t.kind = 'opening_balance'), 0)::bigint AS "allOpened"`,
    ctx.batchId,
    ctx.sourceId,
  )
  return row
}

const PASS_VALUE = `(${cell('uses_remaining')})::bigint * coalesce((${cell('value_per_use')})::bigint, 0)`

const PASS_ROWS = `SELECT r.external_id, r.plan, x.entity_id::uuid AS pass, ${PASS_VALUE} AS minor
  FROM ${STAGING} r
  LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'pass'::import_entity_type
    AND x.external_id = r.external_id
  WHERE r.batch_id = $1::uuid AND r.file = 'passes' AND ${PASS_VALUE} IS NOT NULL`

/**
 * Passes design §9.5: Σ remaining × value per pass against its opening entries. An erased person's rows were scrubbed of their figures,
 * so the source here is what loads, and their count is said by the customers' line.
 */
export const passTotals = async (tx: TenantTx, ctx: StepContext): Promise<OpeningTotals> => {
  const [row] = await tx.$queryRawUnsafe<[OpeningTotals]>(
    `WITH rows AS (${PASS_ROWS}),
     loads AS (SELECT pass, sum(minor) AS wanted FROM rows r WHERE ${LOADS} GROUP BY external_id, pass),
     whole AS (
       SELECT l.wanted, coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                                  JOIN ledger_account a ON a.id = e.account_id
                                  WHERE a.kind = 'pass' AND a.pass_id = l.pass AND t.kind = 'opening_balance'), 0) AS found
       FROM loads l)
     SELECT coalesce((SELECT sum(minor) FROM rows), 0)::bigint AS source,
            0::bigint AS erased,
            coalesce((SELECT sum(wanted) FROM whole), 0)::bigint AS expected,
            coalesce((SELECT sum(found) FROM whole), 0)::bigint AS found,
            (SELECT count(*)::int FROM whole WHERE wanted <> found) AS wrong,
            coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                      JOIN ledger_transaction t ON t.id = e.transaction_id
                      WHERE a.kind = 'pass' AND t.kind = 'opening_balance'), 0)::bigint AS "allOpened"`,
    ctx.batchId,
    ctx.sourceId,
  )
  return row
}

interface UsesRow {
  activity: string
  source: bigint
  skipped: bigint
  expected: bigint
  found: bigint
  wrong: number
}

/**
 * Design §8.4: Σ remaining uses per activity, by what the opening wrote (granted + Σ `opening_balance` uses): a draw here since moves
 * what is left, not those.
 */
const passUses = (tx: TenantTx, ctx: StepContext): Promise<UsesRow[]> =>
  tx.$queryRawUnsafe<UsesRow[]>(
    `WITH rows AS (
       SELECT ${cell('activity_id')} AS activity, r.plan, (${cell('uses_remaining')})::bigint AS uses,
              (SELECT a.uses_granted + coalesce((SELECT sum(u.delta) FROM product_pass_use u
                                                 WHERE u.allowance_id = a.id AND u.kind = 'opening_balance'), 0)
               FROM import_external_ref x
               JOIN product_pass_allowance a ON a.pass_id = x.entity_id::uuid
                 AND a.activity_id = ${resolvedTarget('activity', 'activity_id', '$2')}
               WHERE x.source_id = $2::uuid AND x.entity_type = 'pass'::import_entity_type
                 AND x.external_id = r.external_id) AS opened
       FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'passes' AND ${cell('uses_remaining')} IS NOT NULL)
     SELECT r.activity, sum(r.uses)::bigint AS source,
            coalesce(sum(r.uses) FILTER (WHERE NOT ${LOADS}), 0)::bigint AS skipped,
            coalesce(sum(r.uses) FILTER (WHERE ${LOADS}), 0)::bigint AS expected,
            coalesce(sum(r.opened) FILTER (WHERE ${LOADS}), 0)::bigint AS found,
            (count(*) FILTER (WHERE ${LOADS} AND r.opened IS DISTINCT FROM r.uses))::int AS wrong
     FROM rows r GROUP BY 1 ORDER BY 1`,
    ctx.batchId,
    ctx.sourceId,
  )

/** Distinct ids, as the old system counts passes: how many there are, how many stay out, and how many are here. */
const passCounts = async (tx: TenantTx, ctx: StepContext): Promise<{ skipped: number; found: number }> => {
  const [row] = await tx.$queryRawUnsafe<{ skipped: number; found: number }[]>(
    `SELECT count(DISTINCT r.external_id) FILTER (WHERE NOT ${LOADS})::int AS skipped,
            count(DISTINCT p.id) FILTER (WHERE ${LOADS})::int AS found
     FROM ${STAGING} r
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'pass'::import_entity_type
       AND x.external_id = r.external_id
     LEFT JOIN product_pass p ON p.id = x.entity_id::uuid
     WHERE r.batch_id = $1::uuid AND r.file = 'passes'`,
    ctx.batchId,
    ctx.sourceId,
  )
  return row ?? { skipped: 0, found: 0 }
}

const line = (
  check: VerifyLine['check'],
  file: string,
  { source, skipped, expected, found }: { source: number; skipped: number; expected: number; found: number },
): VerifyLine => ({ check, file, source, skipped, expected, found, difference: expected - found })

/** Design §8.4: Σ remaining uses per activity, Σ value, per pass, and the old system's own count of passes. */
export const passLines = async (tx: TenantTx, ctx: StepContext, control: number | undefined): Promise<VerifyLine[]> => {
  const value = await passTotals(tx, ctx)
  const uses = await passUses(tx, ctx)
  const wrongUses = uses.reduce((sum, row) => sum + row.wrong, 0)
  const counts = await passCounts(tx, ctx)
  const source = Number(value.source)
  const expected = Number(value.expected)
  return [
    ...uses.map((row) =>
      line('passes_uses', row.activity, {
        source: Number(row.source),
        skipped: Number(row.skipped),
        expected: Number(row.expected),
        found: Number(row.found),
      }),
    ),
    line('passes_value', 'passes', { source, skipped: source - expected, expected, found: Number(value.found) }),
    line('passes_per_row', 'passes', {
      source: 0,
      skipped: 0,
      expected: 0,
      found: value.wrong + wrongUses,
    }),
    ...(control === undefined
      ? []
      : [
          line('passes_control', 'passes', {
            source: control,
            skipped: counts.skipped,
            expected: control - counts.skipped,
            found: counts.found,
          }),
        ]),
  ]
}
