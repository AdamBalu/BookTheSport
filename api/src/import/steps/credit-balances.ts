import { openingCreditPosting, postOpening } from '../../sales/ledger/opening-postings'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import { addCounts, cell, inChunk, refreshRefs, resolvedJoin, resolvedTarget, STAGING, verifyByCount } from './step-sql'

const FILE = 'credit_balances'
const ENTITY = 'credit_balance'
const BALANCE = `(${cell('balance')})::int`
const LOADS = `r.plan IN ('create', 'adopt', 'update', 'unchanged')`
const FIRST_SEQ = 0
const LAST_SEQ = 2_147_483_647
const NOON = 'T12:00:00.000Z'

interface OpeningRow {
  profileId: string | null
  minor: number
  asOf: string | null
}

interface AccountDelta {
  accountId: string
  profileId: string
  wanted: bigint
  opened: bigint
  other: boolean
  asOf: string | null
}

/**
 * Credit design §2.8: the anchor reads `occurredAt`, so expiry runs from the source's date, never after the cutover. Noon, so the
 * date stays the same day in the centre's zone. A date in the future of the cutover would hold an expiry off for nothing.
 */
const occurredAt = (asOf: string | null, { cutoverAt }: StepContext): Date => {
  const date = asOf === null ? cutoverAt : new Date(`${asOf.slice(0, 10)}${NOON}`)
  return date < cutoverAt ? date : cutoverAt
}

/**
 * Design §5.3, §7.2: the difference of each account a changed row names. The account is what several source ids of one person
 * share, so what it should hold is the sum of the rows of every ref on it, and what it holds is Σ its `opening_balance` entries.
 * Read from the ledger, so a repeat and a resume find nothing to post, and a row a chunk already created counts on both sides.
 * Before any chunk, in one transaction. `check` blocked what may not move; a spend since then fails the run, and the next
 * `check` says so by row.
 */
const postDeltas = async (tx: TenantTx, ctx: StepContext): Promise<number> => {
  const accounts = await tx.$queryRawUnsafe<AccountDelta[]>(
    `WITH changed AS (
       SELECT DISTINCT r.target_id AS id FROM ${STAGING} r WHERE ${inChunk(FILE, ['update'])}
     )
     SELECT a.id::text AS "accountId", a.customer_profile_id::text AS "profileId",
            (SELECT coalesce(sum(${BALANCE}), 0)::bigint FROM import_external_ref x
             JOIN ${STAGING} r ON r.batch_id = $1::uuid AND r.entity_type = '${ENTITY}' AND r.external_id = x.external_id
             WHERE x.source_id = $4::uuid AND x.entity_id = a.id::text AND x.entity_type = '${ENTITY}'::import_entity_type) AS wanted,
            (SELECT coalesce(0 - sum(e.amount_minor), 0)::bigint FROM ledger_entry e
             JOIN ledger_transaction t ON t.id = e.transaction_id
             WHERE e.account_id = a.id AND t.kind = 'opening_balance') AS opened,
            EXISTS (SELECT 1 FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                    WHERE e.account_id = a.id AND t.kind <> 'opening_balance') AS other,
            (SELECT max(${cell('as_of')}) FROM ${STAGING} r
             WHERE r.batch_id = $1::uuid AND r.entity_type = '${ENTITY}' AND r.target_id = a.id) AS "asOf"
     FROM changed c JOIN ledger_account a ON a.id = c.id
     ORDER BY a.id`,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
    ctx.sourceId,
  )
  let posted = 0
  for (const { profileId, wanted, opened, other, asOf } of accounts) {
    const delta = Number(wanted - opened)
    if (delta === 0) continue
    if (other) throw new Error('A credit account changed in the old system holds more than opening entries.')
    await postOpening(tx, openingCreditPosting(profileId, delta, occurredAt(asOf, ctx)))
    posted += 1
  }
  return posted
}

/** One opening per row: 0 posts nothing, and a person of two source ids gets both, on the one account. */
const postCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const rows = await tx.$queryRawUnsafe<OpeningRow[]>(
    `SELECT ${resolvedTarget('customer_profile', 'customer_id', '$4')}::text AS "profileId", ${BALANCE} AS minor,
            ${cell('as_of')} AS "asOf"
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])} AND ${BALANCE} > 0
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )
  for (const { profileId, minor, asOf } of rows) {
    if (profileId === null) throw new Error('A credit balance resolves to a customer.')
    await postOpening(tx, openingCreditPosting(profileId, minor, occurredAt(asOf, ctx)))
  }
  return rows.length
}

/**
 * The ref names the account, which `postLedger` made: so a re-run finds the balance, and an erasure reaches it. A zero has no
 * account and no ref: it wrote nothing, and a later figure above it opens as any new one does.
 */
const insertCreditRefs = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO import_external_ref (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
     SELECT r.centre_id, $4::uuid, r.batch_id, '${ENTITY}'::import_entity_type, r.external_id, a.id::text, r.checksum, now()
     FROM ${STAGING} r
     ${resolvedJoin('named', 'customer_profile', 'customer_id', '$4')}
     JOIN ledger_account a ON a.kind = 'customer_credit' AND a.customer_profile_id = named.id
     WHERE ${inChunk(FILE, ['create'])} AND ${BALANCE} > 0
     ON CONFLICT (source_id, entity_type, external_id) DO NOTHING`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

/** Design §7.2, §5.3: what a customer held at the cutover, on their own account. An erased person's row never gets here (§10.3). */
export const creditBalancesStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  prepare: async (tx, ctx) => {
    const inserted = await postDeltas(tx, ctx)
    const refs = await refreshRefs(tx, ctx, FILE, ENTITY, FIRST_SEQ, LAST_SEQ)
    return addCounts({ inserted, refs })
  },
  commit: async (tx, ctx, from, to) => {
    const inserted = await postCreated(tx, ctx, from, to)
    return addCounts({ inserted, refs: await insertCreditRefs(tx, ctx, from, to) })
  },
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND ${LOADS} AND (${BALANCE} = 0 OR EXISTS (
       SELECT 1 FROM import_external_ref x JOIN ledger_account a ON a.id::text = x.entity_id
       WHERE x.source_id = $2::uuid AND x.entity_type = '${ENTITY}'::import_entity_type AND x.external_id = r.external_id))`,
    (ctx) => [ctx.sourceId],
  ),
}
