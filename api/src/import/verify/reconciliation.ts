import { STAGING } from '../check/cross-row.sql'
import { TenantTx } from '../db/import-db.service'
import { CURRENCY_DECIMALS } from '../format/format'
import { Manifest } from '../format/manifest'
import { parseMoney } from '../format/parse-money'
import { ReconciliationCheck, VerifyLine } from '../report/sheets'
import {
  AMOUNT,
  ENDS_AT,
  followsSource,
  HOLDS_MONEY_FROM_HERE,
  STARTS_AT,
  STORED_STATUS,
} from '../steps/booking-mapping'
import { IMPORT_STEPS } from '../steps/import-steps'
import { StepContext } from '../steps/step.types'
import { cell, resolvedTarget } from '../steps/step-sql'
import { OpeningTotals, passLines, passTotals, voucherTotals } from './holdings-lines'

const LOADS = `r.plan IN ('create', 'adopt', 'update', 'unchanged')`
const IS_KEPT = `coalesce(r.problems @> '[{"code":"BOOKING_CHANGED_KEPT"}]' OR r.problems @> '[{"code":"HISTORY_CHANGED_KEPT"}]', false)`
/**
 * Design §5.3: a row we kept, or a booking staff touched or took money on here since, says what the old system holds and no longer what is live.
 * Such a row is not moved by this batch: it is counted as skipped, and the amount and the status are not compared.
 */
const COMPARED = `(${LOADS} AND NOT ${IS_KEPT} AND coalesce(b.version, 0) = 0 AND NOT ${HOLDS_MONEY_FROM_HERE('b')})`
const BOOKING_ROWS = `${STAGING} r
  LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'booking'::import_entity_type
    AND x.external_id = r.external_id
  LEFT JOIN booking b ON b.id = x.entity_id::uuid`
const IN_BATCH_BOOKINGS = `r.batch_id = $1::uuid AND r.file = 'bookings'`
const IS_FUTURE_ROW = `${cell('status')} = 'upcoming'`
const IS_PAST_ROW = `${cell('status')} <> 'upcoming'`
/** Spot check: at most this many of one kind, and this many in all. */
const SPOT_CHECK_ALL = 20
const SPOT_CHECK_PER_KIND = 7

export interface ReconciliationInput {
  ctx: StepContext
  /** The centre's zone: a day and a year are the centre's own. */
  timezone: string
  stageRows: Readonly<Record<string, number>>
  manifest: Manifest
  /** From the snapshot to the end of the commit: nothing but the batch's own writes is expected in it. */
  commitWindow: { from: Date; to: Date }
}

interface GroupRow {
  scope: string
  source: number
  skipped: number
  expected: number
  found: number
  source_amount: bigint
  expected_amount: bigint
  found_amount: bigint
}

const lineOf = (
  check: ReconciliationCheck,
  file: string,
  { source, skipped, expected, found }: { source: number; skipped: number; expected: number; found: number },
): VerifyLine => ({ check, file, source, skipped, expected, found, difference: expected - found })

/** A figure that must be 0: there is no source to compare, only what is there. */
const mustBeZero = (check: ReconciliationCheck, file: string, found: number): VerifyLine =>
  lineOf(check, file, { source: 0, skipped: 0, expected: 0, found })

const amountLine = (check: ReconciliationCheck, row: GroupRow): VerifyLine => {
  const source = Number(row.source_amount)
  const expected = Number(row.expected_amount)
  return lineOf(check, row.scope, { source, skipped: source - expected, expected, found: Number(row.found_amount) })
}

const stepLines = async (tx: TenantTx, { ctx, stageRows }: ReconciliationInput): Promise<VerifyLine[]> => {
  const lines: VerifyLine[] = []
  for (const step of IMPORT_STEPS) {
    if ((stageRows[step.file] ?? 0) === 0) continue
    for (const line of await step.verify(tx, ctx)) lines.push({ ...line, check: 'counts' })
  }
  return lines
}

/**
 * Design §8.4: the old system's own figure. It counted the rows `stage` was given. Rows that left staging since, because
 * the person was erased here, are not moved, and they aren't a difference.
 */
const customersControl = async (tx: TenantTx, input: ReconciliationInput): Promise<VerifyLine[]> => {
  const control = input.manifest.controlTotals.customers
  if (control === undefined) return []
  const staged = input.stageRows.customers ?? 0
  const [row] = await tx.$queryRawUnsafe<{ loads: number; found: number }[]>(
    `SELECT count(*) FILTER (WHERE ${LOADS})::int AS loads, count(p.id) FILTER (WHERE ${LOADS})::int AS found
     FROM ${STAGING} r
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'customer_profile'::import_entity_type
       AND x.external_id = r.external_id
     LEFT JOIN customer_profile p ON p.id = x.entity_id::uuid
     WHERE r.batch_id = $1::uuid AND r.file = 'customers'`,
    input.ctx.batchId,
    input.ctx.sourceId,
  )
  const skipped = staged - (row?.loads ?? 0)
  return [
    lineOf('customers_control', 'customers', {
      source: control,
      skipped,
      expected: control - skipped,
      found: row?.found ?? 0,
    }),
  ]
}

/** Design §8.4: count and Σ per court and day, row by row: the same court, customer and activity, the same times, the source's price. */
const futureBookings = async (tx: TenantTx, { ctx, timezone }: ReconciliationInput): Promise<VerifyLine[]> => {
  const resource = resolvedTarget('resource', 'resource_id', '$2')
  const activity = resolvedTarget('activity', 'activity_id', '$2')
  // By the customer's ref, not staging: a merge since the check moved the ref and the booking, and they are still this customer.
  const booker = `(SELECT y.entity_id::uuid FROM import_external_ref y
    WHERE y.source_id = $2::uuid AND y.entity_type = 'customer_profile'::import_entity_type AND y.external_id = ${cell('customer_id')})`
  const here = `(${COMPARED} AND b.origin = 'imported' AND b.status IN ('confirmed_paid', 'confirmed_unpaid')
    AND b.resource_id = ${resource} AND b.starts_at = ${STARTS_AT} AND b.ends_at = ${ENDS_AT}
    AND b.activity_id = ${activity} AND b.booker_profile_id = ${booker})`
  const rows = await tx.$queryRawUnsafe<GroupRow[]>(
    `SELECT ${cell('resource_id')} || ' ' || (${STARTS_AT} AT TIME ZONE $3)::date::text AS scope,
            count(*)::int AS source,
            count(*) FILTER (WHERE NOT ${COMPARED})::int AS skipped,
            count(*) FILTER (WHERE ${COMPARED})::int AS expected,
            count(*) FILTER (WHERE ${here})::int AS found,
            coalesce(sum(${AMOUNT}), 0)::bigint AS source_amount,
            coalesce(sum(${AMOUNT}) FILTER (WHERE ${COMPARED}), 0)::bigint AS expected_amount,
            coalesce(sum(l.amount) FILTER (WHERE ${here}), 0)::bigint AS found_amount
     FROM ${BOOKING_ROWS}
     LEFT JOIN LATERAL (SELECT sum(o.amount_minor) AS amount FROM sales_order_line o
                        WHERE o.booking_id = b.id AND o.kind = 'imported') l ON true
     WHERE ${IN_BATCH_BOOKINGS} AND ${IS_FUTURE_ROW}
     GROUP BY 1 ORDER BY 1`,
    ctx.batchId,
    ctx.sourceId,
    timezone,
  )
  return rows.flatMap((row) => [lineOf('future_bookings', row.scope, row), amountLine('future_bookings_amount', row)])
}

/** A full export names everything still to come: one of this source's that it doesn't name should have been cancelled. */
const futureNotInFile = async (tx: TenantTx, { ctx, manifest }: ReconciliationInput): Promise<VerifyLine[]> => {
  if (!manifest.fullExport) return []
  const [row] = await tx.$queryRawUnsafe<{ found: number }[]>(
    `SELECT count(*)::int AS found
     FROM import_external_ref x
     JOIN booking b ON b.id = x.entity_id::uuid
     WHERE x.source_id = $2::uuid AND x.entity_type = 'booking'::import_entity_type AND ${followsSource('b')}
       AND b.status IN ('confirmed_paid', 'confirmed_unpaid')
       AND NOT EXISTS (SELECT 1 FROM ${STAGING} r WHERE ${IN_BATCH_BOOKINGS} AND r.external_id = x.external_id)`,
    ctx.batchId,
    ctx.sourceId,
  )
  return [mustBeZero('future_not_in_file', 'bookings', row?.found ?? 0)]
}

/** Design §8.4: count per status and year. */
const pastBookings = async (tx: TenantTx, { ctx, timezone }: ReconciliationInput): Promise<VerifyLine[]> => {
  const year = `extract(year FROM ${STARTS_AT} AT TIME ZONE $3)`
  const rows = await tx.$queryRawUnsafe<
    (Omit<GroupRow, 'source_amount' | 'expected_amount' | 'found_amount'> & object)[]
  >(
    `SELECT ${cell('status')} || ' ' || ${year}::int::text AS scope,
            count(*)::int AS source,
            count(*) FILTER (WHERE NOT ${COMPARED})::int AS skipped,
            count(*) FILTER (WHERE ${COMPARED})::int AS expected,
            count(*) FILTER (WHERE ${COMPARED} AND b.status = ${STORED_STATUS}
                               AND extract(year FROM b.starts_at AT TIME ZONE $3) = ${year})::int AS found
     FROM ${BOOKING_ROWS}
     WHERE ${IN_BATCH_BOOKINGS} AND ${IS_PAST_ROW}
     GROUP BY 1 ORDER BY 1`,
    ctx.batchId,
    ctx.sourceId,
    timezone,
  )
  return rows.map((row) => lineOf('past_bookings', row.scope, row))
}

/** Design §7.5, §8.4: count and Σ. A record is never updated, so a row the source changed since stays out of the sum. */
const pastPayments = async (tx: TenantTx, { ctx }: ReconciliationInput): Promise<VerifyLine[]> => {
  const compared = `(${LOADS} AND NOT ${IS_KEPT})`
  const rows = await tx.$queryRawUnsafe<GroupRow[]>(
    `SELECT 'past_payments' AS scope,
            count(*)::int AS source,
            count(*) FILTER (WHERE NOT ${LOADS})::int AS skipped,
            count(*) FILTER (WHERE ${LOADS})::int AS expected,
            count(p.id) FILTER (WHERE ${LOADS})::int AS found,
            coalesce(sum(${AMOUNT}), 0)::bigint AS source_amount,
            coalesce(sum(${AMOUNT}) FILTER (WHERE ${compared}), 0)::bigint AS expected_amount,
            coalesce(sum(p.amount_minor) FILTER (WHERE ${compared}), 0)::bigint AS found_amount
     FROM ${STAGING} r
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'past_payment'::import_entity_type
       AND x.external_id = r.external_id
     LEFT JOIN imported_payment p ON p.id = x.entity_id::uuid
     WHERE r.batch_id = $1::uuid AND r.file = 'past_payments'
     GROUP BY 1`,
    ctx.batchId,
    ctx.sourceId,
  )
  return rows.flatMap((row) => [lineOf('past_payments', row.scope, row), amountLine('past_payments_amount', row)])
}

/**
 * Design §7.2, §8.4: credit per account, since several source ids of one person share one. Opening entries only: a spend or a merge
 * since moves the balance and never these, so they say what was loaded. An account with a ref this file doesn't name can't be
 * compared (a partial export, another source): it stays out of both sides, and the identity takes its entries as they stand.
 */
const creditTotals = async (tx: TenantTx, { ctx }: ReconciliationInput): Promise<OpeningTotals> => {
  const balance = `(${cell('balance')})::bigint`
  const opening = `coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                             WHERE e.account_id = n.account AND t.kind = 'opening_balance'), 0)`
  const [row] = await tx.$queryRawUnsafe<[OpeningTotals]>(
    `WITH rows AS (
       SELECT r.plan, ${balance} AS minor, x.entity_id::uuid AS account
       FROM ${STAGING} r
       LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'credit_balance'::import_entity_type
         AND x.external_id = r.external_id
       WHERE r.batch_id = $1::uuid AND r.file = 'credit_balances' AND ${balance} IS NOT NULL),
     loads AS (SELECT * FROM rows r WHERE ${LOADS}),
     named AS (
       SELECT l.account, sum(l.minor) AS wanted FROM loads l WHERE l.account IS NOT NULL GROUP BY 1),
     partial AS (
       SELECT n.account, n.wanted FROM named n WHERE EXISTS (
         SELECT 1 FROM import_external_ref y
         WHERE y.entity_id = n.account::text AND y.entity_type = 'credit_balance'::import_entity_type
           AND NOT (y.source_id = $2::uuid AND EXISTS (
             SELECT 1 FROM ${STAGING} s WHERE s.batch_id = $1::uuid AND s.file = 'credit_balances' AND s.external_id = y.external_id)))),
     whole AS (
       SELECT n.account, n.wanted, ${opening} AS found FROM named n WHERE n.account NOT IN (SELECT account FROM partial))
     SELECT coalesce((SELECT sum(minor) FROM rows), 0)::bigint AS source,
            coalesce((SELECT sum(minor) FROM rows WHERE plan = 'tombstoned'), 0)::bigint AS erased,
            (coalesce((SELECT sum(minor) FROM loads), 0) - coalesce((SELECT sum(wanted) FROM partial), 0))::bigint AS expected,
            coalesce((SELECT sum(found) FROM whole), 0)::bigint AS found,
            (SELECT count(*)::int FROM whole WHERE wanted <> found) AS wrong,
            coalesce((SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                      JOIN ledger_transaction t ON t.id = e.transaction_id
                      WHERE a.kind = 'customer_credit' AND t.kind = 'opening_balance'), 0)::bigint AS "allOpened"`,
    ctx.batchId,
    ctx.sourceId,
  )
  return row
}

/** Design §7.2, §8.4: each debt's due part, by its opening entries: a payment or a write-off since moves what it owes, not those. */
const debtTotals = async (tx: TenantTx, { ctx }: ReconciliationInput): Promise<OpeningTotals> => {
  const amount = `(${cell('amount')})::bigint`
  const [row] = await tx.$queryRawUnsafe<[OpeningTotals]>(
    `WITH rows AS (
       SELECT r.plan, ${amount} AS minor,
              coalesce((SELECT sum(e.amount_minor) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                        WHERE e.order_due_part_id::text = x.entity_id AND t.kind = 'opening_balance'), 0) AS found
       FROM ${STAGING} r
       LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'debt'::import_entity_type
         AND x.external_id = r.external_id
       WHERE r.batch_id = $1::uuid AND r.file = 'debts' AND ${amount} IS NOT NULL),
     loads AS (SELECT * FROM rows r WHERE ${LOADS})
     SELECT coalesce((SELECT sum(minor) FROM rows), 0)::bigint AS source,
            coalesce((SELECT sum(minor) FROM rows WHERE plan = 'tombstoned'), 0)::bigint AS erased,
            coalesce((SELECT sum(minor) FROM loads), 0)::bigint AS expected,
            coalesce((SELECT sum(found) FROM loads), 0)::bigint AS found,
            (SELECT count(*)::int FROM loads WHERE minor <> found) AS wrong,
            coalesce((SELECT sum(e.amount_minor) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
                      JOIN ledger_transaction t ON t.id = e.transaction_id
                      WHERE a.kind = 'order' AND t.kind = 'opening_balance'), 0)::bigint AS "allOpened"`,
    ctx.batchId,
    ctx.sourceId,
  )
  return row
}

const openingLines = (
  checks: { amount: ReconciliationCheck; rows: ReconciliationCheck; control: ReconciliationCheck },
  file: string,
  totals: OpeningTotals,
  control: string | undefined,
  currency: ReconciliationInput['ctx']['currency'],
): VerifyLine[] => {
  const source = Number(totals.source)
  const expected = Number(totals.expected)
  const found = Number(totals.found)
  const controlMinor = control === undefined ? null : parseMoney(control, CURRENCY_DECIMALS[currency])
  return [
    lineOf(checks.amount, file, { source, skipped: source - expected, expected, found }),
    mustBeZero(checks.rows, file, totals.wrong),
    ...(typeof controlMinor === 'number'
      ? [
          lineOf(checks.control, file, {
            source: controlMinor,
            skipped: source - expected,
            expected: controlMinor - (source - expected),
            found,
          }),
        ]
      : []),
  ]
}

/** Design §8.4, §10.3: the file against the entries, the old system's own figure, and an erased person's credit as one figure. */
const openingMoney = async (tx: TenantTx, input: ReconciliationInput): Promise<VerifyLine[]> => {
  const { ctx, manifest } = input
  const credit = await creditTotals(tx, input)
  const debts = await debtTotals(tx, input)
  const vouchers = await voucherTotals(tx, ctx)
  const erased = Number(credit.erased)
  return [
    ...openingLines(
      { amount: 'credit_amount', rows: 'credit_per_account', control: 'credit_control' },
      'credit_balances',
      credit,
      manifest.controlTotals.totalCredit,
      ctx.currency,
    ),
    lineOf('credit_of_erased', 'credit_balances', { source: erased, skipped: erased, expected: 0, found: 0 }),
    ...openingLines(
      { amount: 'debts_amount', rows: 'debts_per_row', control: 'debts_control' },
      'debts',
      debts,
      manifest.controlTotals.totalDebts,
      ctx.currency,
    ),
    ...openingLines(
      { amount: 'vouchers_amount', rows: 'vouchers_per_row', control: 'vouchers_control' },
      'gift_vouchers',
      vouchers,
      manifest.controlTotals.remainingVoucherValue,
      ctx.currency,
    ),
    ...(await passLines(tx, ctx, manifest.controlTotals.activePasses)),
  ]
}

/**
 * Design §7.2, passes design §9.5, §8.4: Σ `migration_equity` = Σ credit + Σ vouchers + Σ pass value + Σ future settled − Σ debts −
 * what voids of imported holdings took back, debit positive. Those voids are the only `order_adjustment` that touches the account. The whole centre, since the account is one: a booking this batch names should hold what the file says it paid; one it doesn't
 * name, or one we kept, holds what is settled, because a later load left it so (I11). Credit, debts and holdings the same way: what the file
 * says of the rows it can compare, and the entries as they stand of everything else.
 */
const equityIdentity = async (tx: TenantTx, input: ReconciliationInput): Promise<VerifyLine[]> => {
  const { ctx } = input
  const credit = await creditTotals(tx, input)
  const debts = await debtTotals(tx, input)
  const opened = ({ allOpened, found, expected }: OpeningTotals): number => Number(allOpened - found + expected)
  const openedExpected =
    opened(credit) - opened(debts) + opened(await voucherTotals(tx, ctx)) + opened(await passTotals(tx, ctx))
  const [row] = await tx.$queryRawUnsafe<{ expected: bigint; voided: bigint; found: bigint }[]>(
    `WITH settled AS (
       SELECT e.booking_id, 0 - sum(e.amount_minor) AS minor FROM ledger_entry e
       JOIN ledger_transaction t ON t.id = e.transaction_id
       WHERE t.kind = 'imported_settlement' AND e.booking_id IS NOT NULL GROUP BY 1)
     SELECT
       (SELECT coalesce(sum(CASE WHEN r.seq IS NOT NULL AND ${COMPARED} AND ${cell('paid_amount')} IS NOT NULL
                                 THEN (${cell('paid_amount')})::bigint
                                 ELSE coalesce(s.minor, 0) END), 0)::bigint
        FROM booking b
        LEFT JOIN settled s ON s.booking_id = b.id
        LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'booking'::import_entity_type
          AND x.entity_id = b.id::text
        LEFT JOIN ${STAGING} r ON ${IN_BATCH_BOOKINGS} AND r.external_id = x.external_id
        WHERE b.origin = 'imported') AS expected,
       (SELECT coalesce(sum(e.amount_minor), 0)::bigint FROM ledger_entry e
        JOIN ledger_transaction t ON t.id = e.transaction_id
        JOIN ledger_account a ON a.id = e.account_id
        WHERE a.kind = 'migration_equity' AND t.kind = 'order_adjustment') AS voided,
       (SELECT coalesce(sum(e.amount_minor), 0)::bigint FROM ledger_entry e
        JOIN ledger_account a ON a.id = e.account_id WHERE a.kind = 'migration_equity') AS found`,
    ctx.batchId,
    ctx.sourceId,
  )
  const expected = Number(row?.expected ?? 0) + Number(row?.voided ?? 0) + openedExpected
  return [
    lineOf('equity_identity', 'migration_equity', {
      source: expected,
      skipped: 0,
      expected,
      found: Number(row?.found ?? 0),
    }),
  ]
}

const zeroChecks = async (tx: TenantTx, { ctx, commitWindow }: ReconciliationInput): Promise<VerifyLine[]> => {
  const [row] = await tx.$queryRawUnsafe<
    { unbalanced: number; overpaid: number; no_participant: number; no_self: number; accounts: number }[]
  >(
    `SELECT
       (SELECT count(*)::int FROM (
          SELECT e.transaction_id FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
          WHERE t.actor_kind = 'import' GROUP BY 1 HAVING sum(e.amount_minor) <> 0) u) AS unbalanced,
       -- Review H1: the identity reads only what the import posted, so money stranded on a booking by anything else passes it.
       (SELECT count(*)::int FROM (
          SELECT e.booking_id FROM ledger_entry e
          JOIN ledger_account a ON a.id = e.account_id AND a.kind = 'order'
          JOIN booking b ON b.id = e.booking_id AND b.origin = 'imported'
          GROUP BY 1 HAVING sum(e.amount_minor) < 0) o) AS overpaid,
       (SELECT count(*)::int FROM booking b
        WHERE b.origin IN ('imported', 'imported_history')
          AND NOT EXISTS (SELECT 1 FROM booking_participant p WHERE p.booking_id = b.id)) AS no_participant,
       (SELECT count(DISTINCT x.entity_id)::int FROM import_external_ref x
        WHERE x.source_id = $1::uuid AND x.entity_type = 'customer_profile'::import_entity_type
          AND NOT EXISTS (SELECT 1 FROM customer_person s
                          WHERE s.customer_profile_id = x.entity_id::uuid AND s.relation = 'self')) AS no_self,
       -- The tool has no way to Keycloak (design §9). What it would leave is a profile it created that holds an account.
       (SELECT count(*)::int FROM ${STAGING} r
        JOIN customer_profile p ON p.id = r.target_id
        WHERE r.batch_id = $2::uuid AND r.file = 'customers' AND r.plan = 'create'
          AND p.user_account_id IS NOT NULL) AS accounts`,
    ctx.sourceId,
    ctx.batchId,
  )
  const outbox = await tx.notificationOutbox.count({
    where: { centreId: ctx.centreId, createdAt: { gte: commitWindow.from, lte: commitWindow.to } },
  })
  return [
    mustBeZero('ledger_unbalanced', 'ledger', row?.unbalanced ?? 0),
    mustBeZero('bookings_overpaid', 'bookings', row?.overpaid ?? 0),
    mustBeZero('no_participant', 'bookings', row?.no_participant ?? 0),
    mustBeZero('no_self_person', 'customers', row?.no_self ?? 0),
    mustBeZero('outbox_created', 'notification_outbox', outbox),
    mustBeZero('accounts_created', 'customers', row?.accounts ?? 0),
  ]
}

/** Data migration design §8.4: what `verify` compares, reading live tables under RLS. Every difference must be 0. */
export const reconcile = async (tx: TenantTx, input: ReconciliationInput): Promise<VerifyLine[]> => [
  ...(await stepLines(tx, input)),
  ...(await customersControl(tx, input)),
  ...(await futureBookings(tx, input)),
  ...(await futureNotInFile(tx, input)),
  ...(await pastBookings(tx, input)),
  ...(await pastPayments(tx, input)),
  ...(await openingMoney(tx, input)),
  ...(await equityIdentity(tx, input)),
  ...(await zeroChecks(tx, input)),
]

/**
 * Design §8.4: source ids for a person at the centre to open beside the old system, drawn across customers with credit,
 * passes and future bookings, and topped up from everybody. An id only (design §6).
 */
const SPOT_CHECK_PERSON = `c.batch_id = $1::uuid AND c.file = 'customers' AND c.plan IN ('create', 'adopt', 'update', 'unchanged')
    AND c.normalized->>'anonymised_at' IS NULL AND c.normalized->>'_duplicate_of' IS NULL`

/**
 * G1: the holders of a file once, then each one's customer row by the staging index. A correlated EXISTS, and an IN the planner
 * turned back into a nested loop on its estimate of the jsonb filters, read the whole file once per customer: over 14 min a kind
 * at 20 000 customers and 500 000 bookings.
 */
export const spotCheckHoldersSql = (file: string, where: string): string =>
  `WITH holders AS MATERIALIZED (
     SELECT DISTINCT r.normalized->>'customer_id' AS id FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = '${file}' AND r.plan IN ('create', 'adopt', 'update', 'unchanged') AND ${where})
   SELECT c.external_id AS id FROM holders h
   JOIN ${STAGING} c ON c.batch_id = $1::uuid AND c.entity_type = 'customer_profile' AND c.external_id = h.id
   WHERE ${SPOT_CHECK_PERSON}
   ORDER BY random() LIMIT ${String(SPOT_CHECK_PER_KIND)}`

export const spotCheckIds = async (tx: TenantTx, { batchId }: { batchId: string }): Promise<string[]> => {
  const person = SPOT_CHECK_PERSON
  const holding = (file: string, where: string): Promise<{ id: string }[]> =>
    tx.$queryRawUnsafe(spotCheckHoldersSql(file, where), batchId)
  const drawn = [
    ...(await holding('bookings', IS_FUTURE_ROW)),
    ...(await holding('credit_balances', 'true')),
    ...(await holding('passes', 'true')),
  ]
  const anyone = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT c.external_id AS id FROM ${STAGING} c WHERE ${person} ORDER BY random() LIMIT ${String(SPOT_CHECK_ALL)}`,
    batchId,
  )
  return [...new Set([...drawn, ...anyone].map(({ id }) => id))].slice(0, SPOT_CHECK_ALL)
}
