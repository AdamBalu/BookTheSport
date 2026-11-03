import { TenantTx } from '../db/import-db.service'
import { CheckProblem } from './codes'
import { addProblems, BatchScope, resolvedJoin, resolvedTarget, STAGING } from './cross-row.sql'

/** Any entry on what `entries` selects that the import didn't open: the money moved here. */
export const HOLDS_OTHER_ENTRIES = (entries: string): string => `EXISTS (SELECT 1 FROM ledger_entry e
  JOIN ledger_transaction t ON t.id = e.transaction_id WHERE ${entries} AND t.kind <> 'opening_balance')`

/** Changed, and the difference has nowhere true to go: nothing commits until a person settles it. */
export const blockMoney = async (
  tx: TenantTx,
  batchId: string,
  entityType: string,
  seqs: readonly number[],
): Promise<void> => {
  await addProblems(
    tx,
    batchId,
    entityType,
    seqs.map((seq) => ({ seq, problem: { code: 'MONEY_CHANGED_AFTER_LOAD', column: null, severity: 'blocker' } })),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = NULL WHERE r.batch_id = $1::uuid AND r.entity_type = $2 AND r.seq = ANY($3::int[])`,
    batchId,
    entityType,
    seqs,
  )
}

const PRODUCT = resolvedTarget('product', 'product_id', '$2')
const HOLDER = resolvedTarget('customer_profile', 'customer_id', '$2')
const REMAINING = `(r.normalized->>'uses_remaining')::bigint`
const VALUE = `coalesce((r.normalized->>'value_per_use')::bigint, 0)`

/** What the opening entries of one voucher say it held. */
const openedOfVoucher = (voucher: string): string =>
  `(SELECT coalesce(0 - sum(e.amount_minor), 0) FROM ledger_entry e
    JOIN ledger_transaction t ON t.id = e.transaction_id
    JOIN ledger_account a ON a.id = e.account_id
    WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = ${voucher} AND t.kind = 'opening_balance')`

/**
 * Design §5.3, §7.2: a changed voucher is a delta while its account holds nothing but opening entries. The figure held is Σ those
 * entries, read from the ledger, never what a row said it was. Once spent or voided, another figure blocks, and so does a voucher
 * that changed its code or product: `product_gift_voucher_code_once` forbids the one, and a sold item keeps its terms.
 * The same figure with another date blocks nothing.
 */
export const settleVouchersChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     JOIN product_gift_voucher v ON v.id = r.target_id
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'gift_voucher' AND r.plan = 'update' AND (
       v.code_hash IS DISTINCT FROM r.normalized->>'code_hash'
       OR v.product_id IS DISTINCT FROM ${PRODUCT}
       OR ((r.normalized->>'remaining_value')::bigint <> ${openedOfVoucher('v.id')} AND (
         v.voided_at IS NOT NULL
         OR ${HOLDS_OTHER_ENTRIES(`e.account_id = (SELECT a.id FROM ledger_account a WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = v.id)`)})))`,
    batchId,
    sourceId,
  )
  await blockMoney(
    tx,
    batchId,
    'gift_voucher',
    rows.map(({ seq }) => seq),
  )
}

/**
 * Design §5.3's pass row, §7.6, passes design §9.5: a changed pass moves by an `opening_balance` `PassUse` and, with value, a second
 * `opening_balance` entry, while no use and no entry of another kind stands on it. Both figures compare what the opening wrote,
 * never what is left now, so a draw here isn't a difference by itself. Whose it is, what it is, and which activities it covers
 * can't follow at all: a new id can say it. Every row of the pass blocks: one id, one target, one answer.
 */
export const settlePassesChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `WITH changed AS (
       SELECT r.target_id AS pass, sum(${REMAINING} * ${VALUE}) AS wanted,
              bool_or(p.holder_profile_id IS DISTINCT FROM ${HOLDER} OR p.product_id IS DISTINCT FROM ${PRODUCT}) AS party,
              bool_or(l.id IS NULL) AS new_activity,
              bool_or(l.id IS NOT NULL AND ${REMAINING} <> l.uses_granted + coalesce((
                SELECT sum(u.delta) FROM product_pass_use u WHERE u.allowance_id = l.id AND u.kind = 'opening_balance'), 0)) AS uses_differ,
              bool_or(p.voided_at IS NOT NULL) AS voided,
              array_agg(l.id) AS named
       FROM ${STAGING} r
       ${resolvedJoin('named_activity', 'activity', 'activity_id', '$2')}
       JOIN product_pass p ON p.id = r.target_id
       LEFT JOIN product_pass_allowance l ON l.pass_id = p.id AND l.activity_id = named_activity.id
       WHERE r.batch_id = $1::uuid AND r.entity_type = 'pass' AND r.plan = 'update'
       GROUP BY 1),
     standing AS (
       SELECT c.*,
              (SELECT coalesce(0 - sum(e.amount_minor), 0) FROM ledger_entry e
               JOIN ledger_transaction t ON t.id = e.transaction_id JOIN ledger_account a ON a.id = e.account_id
               WHERE a.kind = 'pass' AND a.pass_id = c.pass AND t.kind = 'opening_balance') AS opened,
              EXISTS (SELECT 1 FROM product_pass_use u JOIN product_pass_allowance l ON l.id = u.allowance_id
                      WHERE l.pass_id = c.pass AND u.kind <> 'opening_balance')
              OR ${HOLDS_OTHER_ENTRIES(`e.account_id = (SELECT a.id FROM ledger_account a WHERE a.kind = 'pass' AND a.pass_id = c.pass)`)} AS moved,
              EXISTS (SELECT 1 FROM product_pass_allowance l WHERE l.pass_id = c.pass AND NOT l.id = ANY(c.named)) AS lost_activity
       FROM changed c)
     SELECT r.seq FROM ${STAGING} r JOIN standing s ON s.pass = r.target_id
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'pass' AND r.plan = 'update' AND (
       s.party OR s.new_activity OR s.lost_activity
       OR ((s.uses_differ OR s.wanted <> s.opened) AND (s.moved OR s.voided)))`,
    batchId,
    sourceId,
  )
  await blockMoney(
    tx,
    batchId,
    'pass',
    rows.map(({ seq }) => seq),
  )
}

/**
 * Dates follow the source, and whose membership it is and of what product don't: the group row and its price hang on them. Nor
 * do dates reach one voided here: its row stays ended, so the file would claim what isn't so, and a person has to say which is right.
 */
export const settleMembershipsChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     JOIN product_membership m ON m.id = r.target_id
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'membership' AND r.plan = 'update'
       AND (m.customer_profile_id IS DISTINCT FROM ${HOLDER} OR m.product_id IS DISTINCT FROM ${PRODUCT}
            OR (m.voided_at IS NOT NULL AND (m.starts_on <> (r.normalized->>'valid_from')::date
                                             OR m.ends_on <> (r.normalized->>'valid_until')::date)))`,
    batchId,
    sourceId,
  )
  await blockMoney(
    tx,
    batchId,
    'membership',
    rows.map(({ seq }) => seq),
  )
}

/**
 * Design §3.3: a voucher's natural key is its code, so one live here under no ref of this source is adopted, and writes only a ref.
 * It must then hold what the file says, or the money of one of them is wrong, and a person has to say which.
 */
export const settleAdoptedVouchers = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'gift_voucher' AND r.plan = 'adopt'
       AND (r.normalized->>'remaining_value')::bigint <> coalesce((
         SELECT 0 - sum(e.amount_minor) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id
         WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = r.target_id), 0)`,
    batchId,
  )
  await blockMoney(
    tx,
    batchId,
    'gift_voucher',
    rows.map(({ seq }) => seq),
  )
}

const HOLDING_KINDS: readonly { file: string; entityType: string; kind: string }[] = [
  { file: 'passes', entityType: 'pass', kind: 'pass' },
  { file: 'memberships', entityType: 'membership', kind: 'membership' },
  { file: 'gift_vouchers', entityType: 'gift_voucher', kind: 'gift_voucher' },
]

/** A pass's account and a membership's group row come from what its product is, so a row on a product of another kind can't load. */
const findWrongProductKinds = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  for (const { file, entityType, kind } of HOLDING_KINDS) {
    const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
      `SELECT r.seq FROM ${STAGING} r
       ${resolvedJoin('named_product', 'product', 'product_id', '$2')}
       WHERE r.batch_id = $1::uuid AND r.file = '${file}' AND r.normalized->>'product_id' IS NOT NULL
         AND r.plan IS DISTINCT FROM 'tombstoned'
         AND coalesce(
               (SELECT s.normalized->>'kind' FROM ${STAGING} s
                WHERE s.batch_id = r.batch_id AND s.entity_type = 'product' AND s.external_id = r.normalized->>'product_id'
                LIMIT 1),
               (SELECT l.kind::text FROM product l WHERE l.id = named_product.id)) IS DISTINCT FROM '${kind}'`,
      batchId,
      sourceId,
    )
    await addProblems(
      tx,
      batchId,
      entityType,
      rows.map(({ seq }) => ({
        seq,
        problem: { code: 'HOLDING_PRODUCT_KIND', column: 'product_id', severity: 'blocker' },
      })),
    )
  }
}

const SPANNING_RULES: readonly { file: string; entityType: string; agree: readonly string[] }[] = [
  { file: 'passes', entityType: 'pass', agree: ['product_id', 'customer_id', 'valid_from', 'valid_until'] },
  { file: 'products', entityType: 'product', agree: ['kind', 'name', 'price'] },
]
const PRODUCT_SERVICES_MAX = 10

/** One id on several rows is one holding with one allowance per activity: rows that disagree on the rest can't be told apart. */
const findDisagreeingRows = async (tx: TenantTx, batchId: string): Promise<void> => {
  for (const { file, entityType, agree } of SPANNING_RULES) {
    const shared = agree.map((column) => `coalesce(normalized->>'${column}', '')`).join(` || '|' || `)
    const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
      `SELECT r.seq FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = '${file}' AND r.plan IS DISTINCT FROM 'tombstoned' AND r.external_id IN (
         SELECT external_id FROM ${STAGING}
         WHERE batch_id = $1::uuid AND file = '${file}' AND plan IS DISTINCT FROM 'tombstoned' GROUP BY 1
         HAVING count(DISTINCT ${shared}) > 1
             OR count(*) <> count(DISTINCT coalesce(normalized->>'activity_id', '')))`,
      batchId,
    )
    await addProblems(
      tx,
      batchId,
      entityType,
      rows.map(({ seq }) => ({ seq, problem: { code: 'ID_REPEATED', column: 'id', severity: 'blocker' } })),
    )
  }
}

/** The admin's own rules a single row can't show (`assertReferences`, `assertItemCount`), over the group as it will stand. */
const findInvalidProducts = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const group = resolvedTarget('customer_group', 'group_id', '$2')
  const rows = await tx.$queryRawUnsafe<{ seq: number; column: string }[]>(
    `SELECT r.seq, 'group_id' AS column FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'product' AND r.plan = 'create' AND r.normalized->>'group_id' IS NOT NULL
       AND coalesce(
             (SELECT s.normalized->>'join_rule' FROM ${STAGING} s
              WHERE s.batch_id = r.batch_id AND s.entity_type = 'customer_group' AND s.plan = 'create'
                AND s.external_id = r.normalized->>'group_id' LIMIT 1),
             (SELECT g.join_rule::text FROM pricing_customer_group g WHERE g.id = ${group})) IS DISTINCT FROM 'membership'
     UNION ALL
     SELECT r.seq, 'activity_id' FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'product' AND r.plan = 'create' AND r.external_id IN (
       SELECT external_id FROM ${STAGING} WHERE batch_id = $1::uuid AND entity_type = 'product'
       GROUP BY 1 HAVING count(*) > ${String(PRODUCT_SERVICES_MAX)})`,
    batchId,
    sourceId,
  )
  await addProblems(
    tx,
    batchId,
    'product',
    rows.map(({ seq, column }) => ({ seq, problem: { code: 'CONFIG_INVALID', column, severity: 'blocker' } })),
  )
}

/** `product_gift_voucher_code`, as the gate hashes: `Ab-12` and `AB12` are one code, and only one of them can be spent. */
const findRepeatedVoucherCodes = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'gift_vouchers' AND r.normalized->>'code_hash' IN (
       SELECT normalized->>'code_hash' FROM ${STAGING} WHERE batch_id = $1::uuid AND file = 'gift_vouchers'
       GROUP BY 1 HAVING count(DISTINCT external_id) > 1)`,
    batchId,
  )
  await addProblems(
    tx,
    batchId,
    'gift_voucher',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'VOUCHER_CODE_REPEATED', column: 'code', severity: 'blocker' },
    })),
  )
}

/**
 * Design §7.6: the exclusion on group rows also counts what is live, what `group_memberships` loads and an earlier membership of
 * the file. A membership still loads, because it was paid for and has its own end. It just has no second group row: the row that
 * stands already gives the price. The step asks the same, one row at a time.
 */
const findHeldGroups = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    // G1: MATERIALIZED, or a CTE used once is folded into the EXISTS and resolved again for every membership: 6.7 min at 1 500.
    `WITH product_group AS MATERIALIZED (
       SELECT r.external_id, ${resolvedTarget('customer_group', 'group_id', '$2')} AS group_id
       FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.entity_type = 'product'),
     memberships AS (
       SELECT r.seq, r.target_id, ${HOLDER} AS profile, coalesce(l.grants_group_id, g.group_id) AS group_id,
              daterange((r.normalized->>'valid_from')::date, (r.normalized->>'valid_until')::date, '[]') AS during
       FROM ${STAGING} r
       ${resolvedJoin('named_product', 'product', 'product_id', '$2')}
       LEFT JOIN product l ON l.id = named_product.id
       LEFT JOIN product_group g ON g.external_id = r.normalized->>'product_id'
       WHERE r.batch_id = $1::uuid AND r.entity_type = 'membership' AND r.plan IN ('create', 'update')
         AND (r.normalized->>'valid_from')::date <= (r.normalized->>'valid_until')::date),
     staged_rows AS MATERIALIZED (
       SELECT ${HOLDER} AS profile, ${resolvedTarget('customer_group', 'group_id', '$2')} AS group_id,
              daterange((r.normalized->>'valid_from')::date, (r.normalized->>'valid_until')::date, '[]') AS during
       FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND r.plan = 'create')
     SELECT m.seq FROM memberships m
     WHERE EXISTS (SELECT 1 FROM pricing_group_membership g
                   WHERE g.customer_profile_id = m.profile AND g.group_id = m.group_id AND g.revoked_at IS NULL
                     AND g.membership_id IS DISTINCT FROM m.target_id
                     AND daterange(g.valid_from, g.valid_until, '[]') && m.during)
        OR EXISTS (SELECT 1 FROM staged_rows s WHERE s.profile = m.profile AND s.group_id = m.group_id AND s.during && m.during)
        OR EXISTS (SELECT 1 FROM memberships o WHERE o.seq < m.seq AND o.profile = m.profile AND o.group_id = m.group_id
                     AND o.during && m.during)`,
    batchId,
    sourceId,
  )
  const held: CheckProblem = { code: 'MEMBERSHIP_GROUP_HELD', column: 'valid_from', severity: 'warning' }
  await addProblems(
    tx,
    batchId,
    'membership',
    rows.map(({ seq }) => ({ seq, problem: held })),
  )
}

/** Passes design §9.5: what would otherwise stop a chunk at commit, or load a holding nobody could use. After every plan is set. */
export const findHoldingProblems = async (tx: TenantTx, scope: BatchScope): Promise<void> => {
  await findWrongProductKinds(tx, scope)
  await findDisagreeingRows(tx, scope.batchId)
  await findInvalidProducts(tx, scope)
  await findRepeatedVoucherCodes(tx, scope.batchId)
  await findHeldGroups(tx, scope)
}
