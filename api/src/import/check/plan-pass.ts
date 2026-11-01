import { TenantTx } from '../db/import-db.service'
import { BatchProblem } from './codes'
import { addProblems, BatchScope, STAGING } from './cross-row.sql'

const HAS_BLOCKER = `r.problems @> '[{"severity":"blocker"}]'`
const UUID = `'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`
/** A row whose plan is still open: nothing has decided it, and nothing blocks it. */
const OPEN = `r.plan IS NULL AND NOT coalesce(${HAS_BLOCKER}, false)`

/** Rows `check` leaves to a person: a config row of ours always wins over a changed source (design §5.3). */
const CONFIG_ENTITIES = [
  'activity',
  'resource',
  'add_on',
  'opening_schedule',
  'opening_exception',
  'resource_closure',
  'customer_group',
  'price_list',
  'benefit_provider',
  'company',
  'number_series',
  'product',
  'discount_code',
]
const MONEY_ENTITIES = ['credit_balance', 'debt', 'gift_voucher', 'pass']

/** Rows that exist here with this source's id: their target is ours, followed through a merge (design §5.3). */
const followRefs = (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r
     SET target_id = CASE WHEN x.entity_id ~ ${UUID} THEN x.entity_id::uuid ELSE r.target_id END,
         plan = CASE WHEN x.checksum = r.checksum THEN 'unchanged' ELSE 'update' END
     FROM import_external_ref x
     WHERE r.batch_id = $1::uuid AND ${OPEN} AND x.source_id = $2::uuid AND x.entity_type::text = r.entity_type
       AND x.external_id = r.external_id`,
    batchId,
    sourceId,
  )

const followMerges = (tx: TenantTx, batchId: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET target_id = p.merged_into_id
     FROM customer_profile p
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.plan IN ('unchanged', 'update')
       AND p.id = r.target_id AND p.merged_into_id IS NOT NULL`,
    batchId,
  )

/** Adds one warning, or blocker, to every changed row a query selects, and settles its plan. */
const settleChanged = async (
  tx: TenantTx,
  batchId: string,
  rule: {
    entityType: string
    where: string
    code: BatchProblem['code']
    severity: BatchProblem['severity']
    plan: string | null
  },
): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.entity_type = $2 AND r.plan = 'update' AND ${rule.where}`,
    batchId,
    rule.entityType,
  )
  await addProblems(
    tx,
    batchId,
    rule.entityType,
    rows.map(({ seq }) => ({ seq, problem: { code: rule.code, column: null, severity: rule.severity } })),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = $3
     WHERE r.batch_id = $1::uuid AND r.entity_type = $2 AND r.seq = ANY($4::int[])`,
    batchId,
    rule.entityType,
    rule.plan,
    rows.map(({ seq }) => seq),
  )
}

/** Design §5.3's table: who owns a row that changed in the source. What is left stays `update`. */
const settleOwners = async (tx: TenantTx, batchId: string): Promise<void> => {
  await settleChanged(tx, batchId, {
    entityType: 'booking',
    where: `EXISTS (SELECT 1 FROM booking b WHERE b.id = r.target_id AND b.origin = 'imported_history')`,
    code: 'HISTORY_CHANGED_KEPT',
    severity: 'warning',
    plan: 'unchanged',
  })
  await settleChanged(tx, batchId, {
    entityType: 'booking',
    where: `EXISTS (SELECT 1 FROM booking b WHERE b.id = r.target_id AND (b.origin <> 'imported' OR b.version > 0))`,
    code: 'BOOKING_CHANGED_KEPT',
    severity: 'warning',
    plan: 'unchanged',
  })
  await settleChanged(tx, batchId, {
    entityType: 'customer_profile',
    where: `EXISTS (SELECT 1 FROM customer_profile p WHERE p.id = r.target_id
                    AND (p.user_account_id IS NOT NULL OR p.updated_by IS NOT NULL))`,
    code: 'PROFILE_OURS_WINS',
    severity: 'warning',
    plan: 'update',
  })
  for (const entityType of CONFIG_ENTITIES) {
    await settleChanged(tx, batchId, {
      entityType,
      where: 'true',
      code: 'CONFIG_OURS_WINS',
      severity: 'warning',
      plan: 'unchanged',
    })
  }
  // Until I14 and I16 no such ref exists. They allow a delta while the account holds only opening entries (design §5.3).
  for (const entityType of MONEY_ENTITIES) {
    await settleChanged(tx, batchId, {
      entityType,
      where: 'true',
      code: 'MONEY_CHANGED_AFTER_LOAD',
      severity: 'blocker',
      plan: null,
    })
  }
}

interface AdoptionRule {
  file: string
  table: string
  /** The match of a live row `l` with a staged row `r`. */
  on: string
}

/** Design §3.4: adopt, then create. A name is exact: a typo creates a new archived row the admin can see and remove. */
const ADOPTIONS: readonly AdoptionRule[] = [
  { file: 'centre_settings', table: 'centre_settings', on: 'true' },
  { file: 'company', table: 'centre_company', on: 'true' },
  { file: 'number_series', table: 'billing_number_series', on: `l.kind::text = r.normalized->>'kind'` },
  { file: 'activities', table: 'catalogue_activity', on: `l.name = r.normalized->>'name'` },
  { file: 'resources', table: 'catalogue_resource', on: `l.name = r.normalized->>'name'` },
  {
    file: 'add_ons',
    table: 'catalogue_add_on',
    on: `l.name = r.normalized->>'name' AND l.activity_id = (
           SELECT a.target_id FROM ${STAGING} a WHERE a.batch_id = r.batch_id AND a.file = 'activities'
             AND a.external_id = r.normalized->>'activity_id' LIMIT 1)`,
  },
  { file: 'customer_groups', table: 'pricing_customer_group', on: `l.name = r.normalized->>'name'` },
  { file: 'price_lists', table: 'pricing_price_list', on: `l.name = r.normalized->>'name'` },
  { file: 'benefit_providers', table: 'benefit_provider', on: `l.name = r.normalized->>'name'` },
]

const adoptConfig = async (tx: TenantTx, { batchId, centreId }: BatchScope): Promise<void> => {
  for (const { file, table, on } of ADOPTIONS) {
    await tx.$executeRawUnsafe(
      `UPDATE ${STAGING} r SET plan = 'adopt', target_id = l.id
       FROM ${table} l
       WHERE r.batch_id = $1::uuid AND r.file = $2 AND ${OPEN} AND l.centre_id = $3::uuid AND ${on}`,
      batchId,
      file,
      centreId,
    )
  }
}

/** Design §10.1: a matching e-mail on a live profile, with or without an account, is adopted. A phone never matches. */
const adoptProfiles = async (tx: TenantTx, { batchId, centreId }: BatchScope): Promise<void> => {
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'adopt', target_id = p.id
     FROM customer_profile p
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND ${OPEN} AND p.centre_id = $2::uuid
       AND p.email_normalized = r.normalized->>'email'
       AND p.merged_into_id IS NULL AND p.anonymised_at IS NULL AND p.deleted_at IS NULL`,
    batchId,
    centreId,
  )
}

/** The second row of one person takes the first's target, whatever that became. */
const pointDuplicates = (tx: TenantTx, batchId: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET target_id = first.target_id
     FROM ${STAGING} first
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.normalized->>'_duplicate_of' IS NOT NULL
       AND first.batch_id = r.batch_id AND first.file = r.file AND first.external_id = r.normalized->>'_duplicate_of'`,
    batchId,
  )

/** Plan M8: a number a live profile holds, and it isn't this person. The unique index would refuse it at commit. */
const findTakenNumbers = async (tx: TenantTx, { batchId, centreId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     JOIN customer_profile p ON p.centre_id = $2::uuid AND p.customer_number = r.normalized->>'customer_number'
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.plan IS DISTINCT FROM 'tombstoned' AND p.id <> r.target_id
       AND p.merged_into_id IS DISTINCT FROM r.target_id`,
    batchId,
    centreId,
  )
  await addProblems(
    tx,
    batchId,
    'customer_profile',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'CUSTOMER_NUMBER_TAKEN', column: 'customer_number', severity: 'blocker' },
    })),
  )
}

/** Design §8.1: against live rows too, through the court the row resolves to. The booking's own row doesn't count. */
const findLiveOverlaps = async (tx: TenantTx, { batchId, centreId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT DISTINCT r.seq FROM ${STAGING} r
     JOIN ${STAGING} court ON court.batch_id = r.batch_id AND court.file = 'resources'
       AND court.external_id = r.normalized->>'resource_id'
     JOIN booking b ON b.centre_id = $2::uuid AND b.resource_id = court.target_id AND b.id <> r.target_id
       AND b.status NOT IN ('cancelled', 'expired') AND b.origin <> 'imported_history' AND b.deleted_at IS NULL
       AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(
             (r.normalized->>'starts_at')::timestamptz, (r.normalized->>'ends_at')::timestamptz, '[)')
     WHERE r.batch_id = $1::uuid AND r.file = 'bookings' AND r.plan IS DISTINCT FROM 'tombstoned'
       AND r.normalized->>'_future' = 'true' AND r.normalized->>'status' = 'upcoming'
       AND (r.normalized->>'starts_at')::timestamptz < (r.normalized->>'ends_at')::timestamptz`,
    batchId,
    centreId,
  )
  await addProblems(
    tx,
    batchId,
    'booking',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'BOOKING_OVERLAP_LIVE', column: 'starts_at', severity: 'blocker' },
    })),
  )
}

const DELETIONS: readonly (Pick<BatchProblem, 'code' | 'severity'> & { entityType: string; file: string })[] = [
  { entityType: 'booking', file: 'bookings', code: 'DELETED_BOOKING_CANCELLED', severity: 'warning' },
  { entityType: 'customer_profile', file: 'customers', code: 'DELETED_CUSTOMER_KEPT', severity: 'warning' },
  { entityType: 'credit_balance', file: 'credit_balances', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'debt', file: 'debts', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'gift_voucher', file: 'gift_vouchers', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
]

/**
 * Design §5.4: under `fullExport`, a ref no longer in the export is a row the source deleted. A file not sent at all says
 * nothing, because a centre may send only what it wants loaded. History isn't deleted, and neither is a booking that ended.
 */
const findDeletions = async (
  tx: TenantTx,
  { batchId, sourceId }: BatchScope,
  stagedFiles: readonly string[],
): Promise<BatchProblem[]> => {
  const found: BatchProblem[] = []
  for (const { entityType, file, code, severity } of DELETIONS) {
    if (!stagedFiles.includes(file)) continue
    const live =
      entityType === 'booking'
        ? `AND EXISTS (SELECT 1 FROM booking b WHERE b.id::text = x.entity_id AND b.origin = 'imported'
                     AND b.status NOT IN ('cancelled', 'expired', 'completed', 'no_show'))`
        : ''
    const rows = await tx.$queryRawUnsafe<{ external_id: string }[]>(
      `SELECT x.external_id FROM import_external_ref x
       WHERE x.source_id = $2::uuid AND x.entity_type::text = $3 ${live}
         AND NOT EXISTS (SELECT 1 FROM ${STAGING} r
                         WHERE r.batch_id = $1::uuid AND r.entity_type = $3 AND r.external_id = x.external_id)`,
      batchId,
      sourceId,
      entityType,
    )
    for (const { external_id: id } of rows) found.push({ code, severity, column: null, file, id })
  }
  return found
}

/**
 * Data migration design §5.3, §10.1, §3.4: the plan of every row against refs, tombstones (settled in the row pass) and live
 * rows. It only reads what is live. A row with a blocker keeps no plan: nothing commits while one exists.
 */
export const planPass = async (
  tx: TenantTx,
  scope: BatchScope,
  options: { fullExport: boolean; stagedFiles: readonly string[] },
): Promise<BatchProblem[]> => {
  const { batchId } = scope
  await followRefs(tx, scope)
  await followMerges(tx, batchId)
  await settleOwners(tx, batchId)
  await adoptConfig(tx, scope)
  await adoptProfiles(tx, scope)
  await tx.$executeRawUnsafe(`UPDATE ${STAGING} r SET plan = 'create' WHERE r.batch_id = $1::uuid AND ${OPEN}`, batchId)
  await pointDuplicates(tx, batchId)
  await findTakenNumbers(tx, scope)
  await findLiveOverlaps(tx, scope)
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = NULL WHERE r.batch_id = $1::uuid AND ${HAS_BLOCKER}`,
    batchId,
  )
  return options.fullExport ? findDeletions(tx, scope, options.stagedFiles) : []
}
