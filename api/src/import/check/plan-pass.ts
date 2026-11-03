import { TenantTx } from '../db/import-db.service'
import { followsSource } from '../steps/booking-mapping'
import { NOTE_PART_MAX, NOTE_PREFIX } from '../steps/customer-notes'
import { BatchProblem, CheckProblem } from './codes'
import {
  addProblems,
  BatchScope,
  notSavedByStaff,
  resolvedFrom,
  resolvedJoin,
  resolvedTarget,
  STAGING,
} from './cross-row.sql'
import {
  blockMoney,
  findHoldingProblems,
  HOLDS_OTHER_ENTRIES,
  settleAdoptedVouchers,
  settleMembershipsChanged,
  settlePassesChanged,
  settleVouchersChanged,
} from './holdings-plan'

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

/**
 * Design §5.3, §7.2: a changed credit row is a delta while the account holds nothing but opening entries. The account is one per
 * person and several source ids may share it, so the compare is by account: the rows of its refs against Σ its opening entries.
 * It blocks when that differs and the difference has nowhere true to go: the money moved here since (a spend, a refund, a merge,
 * and a merged-away account stays behind its survivor), or a ref on the account, of this source or another, isn't in this file, so
 * what the account should hold can't be known. The same sum with another `as_of` blocks nothing, because nothing would post.
 */
const settleCreditChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `WITH standing AS (
       SELECT c.account,
              (SELECT coalesce(sum((s.normalized->>'balance')::bigint), 0) FROM ${STAGING} s
               WHERE s.batch_id = $1::uuid AND s.entity_type = 'credit_balance' AND s.target_id = c.account
                 AND s.plan IN ('update', 'unchanged')) AS wanted,
              (SELECT coalesce(0 - sum(e.amount_minor), 0) FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
               WHERE e.account_id = c.account AND t.kind = 'opening_balance') AS opened,
              ${HOLDS_OTHER_ENTRIES('e.account_id = c.account')} AS moved,
              EXISTS (SELECT 1 FROM ledger_account a JOIN customer_profile p ON p.id = a.customer_profile_id
                      WHERE a.id = c.account AND p.merged_into_id IS NOT NULL) AS merged,
              EXISTS (SELECT 1 FROM import_external_ref x
                      WHERE x.entity_id = c.account::text AND x.entity_type = 'credit_balance'::import_entity_type
                        AND NOT (x.source_id = $2::uuid AND EXISTS (
                          SELECT 1 FROM ${STAGING} n WHERE n.batch_id = $1::uuid AND n.entity_type = 'credit_balance'
                            AND n.external_id = x.external_id))) AS unnamed
       FROM (SELECT DISTINCT r.target_id AS account FROM ${STAGING} r
             WHERE r.batch_id = $1::uuid AND r.entity_type = 'credit_balance' AND r.plan = 'update') c)
     SELECT r.seq FROM ${STAGING} r JOIN standing s ON s.account = r.target_id
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'credit_balance' AND r.plan = 'update'
       AND s.wanted <> s.opened AND (s.moved OR s.merged OR s.unnamed)`,
    batchId,
    sourceId,
  )
  await blockMoney(
    tx,
    batchId,
    'credit_balance',
    rows.map(({ seq }) => seq),
  )
}

const DEBTOR = resolvedTarget('customer_profile', 'customer_id', '$2')
const DEBT_BOOKING = resolvedTarget('booking', 'booking_id', '$2')

/**
 * Design §5.3, §7.2: a changed debt is a delta while its due part holds nothing but opening entries. Once paid, waived or written
 * off, another amount blocks. Who owes it, on what, and whether it is a charge or a fee can't follow at all: the part, the order
 * and what was paid hang on them. A new row with a new id can say it.
 */
const settleDebtsChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     JOIN sales_order_due_part p ON p.id = r.target_id
     JOIN sales_order o ON o.id = p.order_id
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'debt' AND r.plan = 'update' AND (
       p.purpose::text <> r.normalized->>'kind'
       OR o.customer_profile_id IS DISTINCT FROM ${DEBTOR}
       OR (SELECT e.booking_id FROM ledger_entry e WHERE e.order_due_part_id = p.id LIMIT 1) IS DISTINCT FROM ${DEBT_BOOKING}
       OR ((r.normalized->>'amount')::int <> p.amount_minor AND ${HOLDS_OTHER_ENTRIES('e.order_due_part_id = p.id')}))`,
    batchId,
    sourceId,
  )
  await blockMoney(
    tx,
    batchId,
    'debt',
    rows.map(({ seq }) => seq),
  )
}

/** Design §5.3's table: who owns a row that changed in the source. What is left stays `update`. */
const settleOwners = async (tx: TenantTx, scope: BatchScope): Promise<void> => {
  const { batchId } = scope
  // Review M2: history never follows, and a future booking, paid above all, is never dropped (design §6).
  await settleChanged(tx, batchId, {
    entityType: 'booking',
    where: `r.normalized->>'status' = 'upcoming'
      AND EXISTS (SELECT 1 FROM booking b WHERE b.id = r.target_id AND b.origin = 'imported_history')`,
    code: 'HISTORY_BECAME_FUTURE',
    severity: 'blocker',
    plan: null,
  })
  await settleChanged(tx, batchId, {
    entityType: 'booking',
    where: `EXISTS (SELECT 1 FROM booking b WHERE b.id = r.target_id AND b.origin = 'imported_history')`,
    code: 'HISTORY_CHANGED_KEPT',
    severity: 'warning',
    plan: 'unchanged',
  })
  await settleChanged(tx, batchId, {
    entityType: 'booking',
    where: `EXISTS (SELECT 1 FROM booking b WHERE b.id = r.target_id AND NOT ${followsSource('b')})`,
    code: 'BOOKING_CHANGED_KEPT',
    severity: 'warning',
    plan: 'unchanged',
  })
  // `bts_import` may only insert a past payment, a visit is what happened, and an issued document never changes: none follows
  // the source (design §5.3, §7.5).
  for (const entityType of ['past_payment', 'visit', 'billing_document']) {
    await settleChanged(tx, batchId, {
      entityType,
      where: 'true',
      code: 'HISTORY_CHANGED_KEPT',
      severity: 'warning',
      plan: 'unchanged',
    })
  }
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
  await settleCreditChanged(tx, scope)
  await settleDebtsChanged(tx, scope)
  await settleVouchersChanged(tx, scope)
  await settlePassesChanged(tx, scope)
  await settleMembershipsChanged(tx, scope)
}

interface AdoptionRule {
  file: string
  table: string
  /** The match of a live row `l` with a staged row `r`. */
  on: string
}

/** With two live rows of a name, the one still in use: bookings must not attach to an archived court when a live one exists. */
const liveByName = (table: string, extra = ''): string =>
  `l.id = (SELECT o.id FROM ${table} o
           WHERE o.centre_id = l.centre_id AND o.name = r.normalized->>'name' ${extra}
           ORDER BY o.archived_at NULLS FIRST, o.id LIMIT 1)`
const ACTIVITY = resolvedTarget('activity', 'activity_id', '$4')
const RESOURCE = resolvedTarget('resource', 'resource_id', '$4')

/** Design §3.3's natural keys, §3.4: adopt, then create. A name is exact: a typo creates a new archived row the admin can see and remove. */
const ADOPTIONS: readonly AdoptionRule[] = [
  { file: 'centre_settings', table: 'centre_settings', on: 'true' },
  { file: 'company', table: 'centre_company', on: 'true' },
  { file: 'number_series', table: 'billing_number_series', on: `l.kind::text = r.normalized->>'kind'` },
  { file: 'activities', table: 'catalogue_activity', on: liveByName('catalogue_activity') },
  {
    file: 'resources',
    table: 'catalogue_resource',
    on: liveByName(
      'catalogue_resource',
      `AND EXISTS (SELECT 1 FROM catalogue_resource_activity a WHERE a.resource_id = o.id AND a.activity_id = ${ACTIVITY})`,
    ),
  },
  {
    file: 'add_ons',
    table: 'catalogue_add_on',
    on: liveByName('catalogue_add_on', `AND o.activity_id = ${ACTIVITY}`),
  },
  {
    file: 'opening_hours',
    table: 'catalogue_opening_schedule',
    on: `l.valid_from = (r.normalized->>'valid_from')::date AND l.resource_id IS NOT DISTINCT FROM ${RESOURCE}`,
  },
  {
    file: 'opening_exceptions',
    table: 'catalogue_opening_exception',
    on: `l.deleted_at IS NULL AND l.date_from = (r.normalized->>'date_from')::date
         AND l.resource_id IS NOT DISTINCT FROM ${RESOURCE}`,
  },
  {
    file: 'closures',
    table: 'catalogue_resource_closure',
    on: `l.deleted_at IS NULL AND l.starts_at = (r.normalized->>'starts_at')::timestamptz AND l.resource_id = ${RESOURCE}`,
  },
  { file: 'customer_groups', table: 'pricing_customer_group', on: liveByName('pricing_customer_group') },
  { file: 'price_lists', table: 'pricing_price_list', on: `l.name = r.normalized->>'name'` },
  { file: 'benefit_providers', table: 'benefit_provider', on: `l.name = r.normalized->>'name'` },
  {
    file: 'products',
    table: 'product',
    on: `l.id = (SELECT o.id FROM product o
                 WHERE o.centre_id = l.centre_id AND o.kind::text = r.normalized->>'kind' AND o.name = r.normalized->>'name'
                   AND o.deleted_at IS NULL
                 ORDER BY CASE o.status WHEN 'active' THEN 0 ELSE 1 END, o.id LIMIT 1)`,
  },
  { file: 'discount_codes', table: 'product_discount_code', on: `l.code = (r.normalized->>'code')::citext` },
  { file: 'gift_vouchers', table: 'product_gift_voucher', on: `l.code_hash = r.normalized->>'code_hash'` },
  { file: 'billing_documents', table: 'billing_document', on: `l.number = r.normalized->>'number'` },
]

const adoptConfig = async (tx: TenantTx, { batchId, centreId, sourceId }: BatchScope): Promise<void> => {
  for (const { file, table, on } of ADOPTIONS) {
    // An id that spans rows adopts as one: all its rows take the match any of them found.
    await tx.$executeRawUnsafe(
      `UPDATE ${STAGING} target SET plan = 'adopt', target_id = found.id
       FROM (SELECT DISTINCT ON (r.seq) r.seq, r.external_id, l.id
             FROM ${STAGING} r, ${table} l
             WHERE r.batch_id = $1::uuid AND r.file = $2 AND ${OPEN} AND l.centre_id = $3::uuid AND ${on}
               AND $4::uuid IS NOT NULL
             ORDER BY r.seq, l.id) found
       WHERE target.batch_id = $1::uuid AND target.file = $2 AND target.plan IS NULL
         AND (target.seq = found.seq OR target.external_id = found.external_id)`,
      batchId,
      file,
      centreId,
      sourceId,
    )
  }
}

/**
 * Sport presets design §11.2: an adopted or unchanged row writes nothing, so "the court gets the surface Other" and "fill in
 * the sport column" would promise what no run does. Only a row that is created is told how it was read.
 */
const PRESET_NOTES = ['SPORT_MATCHED', 'SPORT_DOUBTFUL', 'SPORT_KEPT_CUSTOM', 'SURFACE_MATCHED', 'SURFACE_KEPT_CUSTOM']

const dropPresetNotes = (tx: TenantTx, batchId: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r
     SET problems = (SELECT nullif(coalesce(jsonb_agg(p), '[]'::jsonb), '[]'::jsonb)
                     FROM jsonb_array_elements(r.problems) p WHERE NOT p->>'code' = ANY($2::text[]))
     WHERE r.batch_id = $1::uuid AND r.file IN ('activities', 'resources') AND r.plan IN ('adopt', 'unchanged')
       AND r.problems IS NOT NULL`,
    batchId,
    PRESET_NOTES,
  )

/** Sport presets design §11.2: adoption is by exact name, so "Skvoš" beside a live "Squash" is another sport until a person says not. */
const findSportsAlsoLive = async (tx: TenantTx, { batchId, centreId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number; preset: string }[]>(
    `SELECT r.seq, r.normalized->>'_sport_preset' AS preset FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'activities' AND r.plan = 'create' AND EXISTS (
       SELECT 1 FROM catalogue_activity l
       WHERE l.centre_id = $2::uuid AND l.archived_at IS NULL AND l.deleted_at IS NULL
         AND l.sport_preset::text = r.normalized->>'_sport_preset')`,
    batchId,
    centreId,
  )
  await addProblems(
    tx,
    batchId,
    'activity',
    rows.map(({ seq, preset }) => ({
      seq,
      problem: { code: 'SPORT_ALSO_LIVE', column: 'sport', severity: 'warning', args: { preset } },
    })),
  )
}

/**
 * Design §3.4: the settings row always exists. Once an admin has saved the rules, ours win and the row is reported (§5.3);
 * until then the file's values apply, and the step writes only a real difference.
 */
const settleSettings = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r JOIN centre_settings s ON s.centre_id = r.centre_id
     WHERE r.batch_id = $1::uuid AND r.file = 'centre_settings' AND r.plan = 'adopt' AND NOT ${notSavedByStaff('s')}`,
    batchId,
  )
  await addProblems(
    tx,
    batchId,
    'centre_settings',
    rows.map(({ seq }) => ({ seq, problem: { code: 'CONFIG_OURS_WINS', column: null, severity: 'warning' } })),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'unchanged'
     WHERE r.batch_id = $1::uuid AND r.file = 'centre_settings' AND r.seq = ANY($2::int[])`,
    batchId,
    rows.map(({ seq }) => seq),
  )
}

/** G1: the profile and the group as `profile.id`, `named_group.id`, never matched on their subqueries (`resolvedFrom`). */
const PROFILE = resolvedFrom('profile', 'customer_profile', 'customer_id', '$2')
const PROFILE_AND_GROUP = `${PROFILE} CROSS JOIN ${resolvedFrom('named_group', 'customer_group', 'group_id', '$2')}`

/** Rows with no ref of their own (design §3.3, append-only) that are already here: the report says so, and nothing writes. */
const settleAppendOnly = async (tx: TenantTx, { batchId, sourceId }: BatchScope, cutoverAt: Date): Promise<void> => {
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'unchanged'
     WHERE r.batch_id = $1::uuid AND r.file = 'consents' AND r.plan = 'create' AND EXISTS (
       SELECT 1 FROM ${PROFILE} JOIN customer_consent o ON o.customer_profile_id = profile.id
       WHERE o.kind::text = r.normalized->>'kind'
         AND o.given_at = (r.normalized->>'given_at')::timestamptz AND o.source = 'imported')`,
    batchId,
    sourceId,
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'unchanged'
     WHERE r.batch_id = $1::uuid AND r.file = 'customer_notes' AND r.plan = 'create' AND EXISTS (
       SELECT 1 FROM ${PROFILE} JOIN customer_note o ON o.customer_profile_id = profile.id
       WHERE o.created_at = coalesce((r.normalized->>'created_at')::timestamptz, $3::timestamptz)
         AND o.text = '${NOTE_PREFIX}' || substr(r.normalized->>'text', 1, ${String(NOTE_PART_MAX)}))`,
    batchId,
    sourceId,
    cutoverAt,
  )
}

/**
 * Design §7.6: the exclusion on memberships also counts what is live. The same start is the same membership, adopted. Any
 * other overlap with a live row: the live one wins, and the row is reported, or the constraint would stop the commit.
 */
const settleMemberships = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const during = `daterange((r.normalized->>'valid_from')::date, (r.normalized->>'valid_until')::date, '[]')`
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'adopt'
     WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND r.plan = 'create' AND EXISTS (
       SELECT 1 FROM ${PROFILE_AND_GROUP}
       JOIN pricing_group_membership m ON m.customer_profile_id = profile.id AND m.group_id = named_group.id
       WHERE m.revoked_at IS NULL AND m.valid_from = (r.normalized->>'valid_from')::date)`,
    batchId,
    sourceId,
  )
  const rows = await tx.$queryRawUnsafe<{ seq: number; row_no: number }[]>(
    `SELECT r.seq, r.row_no FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND r.plan = 'create' AND EXISTS (
       SELECT 1 FROM ${PROFILE_AND_GROUP}
       JOIN pricing_group_membership m ON m.customer_profile_id = profile.id AND m.group_id = named_group.id
       WHERE m.revoked_at IS NULL AND daterange(m.valid_from, m.valid_until, '[]') && ${during})`,
    batchId,
    sourceId,
  )
  await addProblems(
    tx,
    batchId,
    'group_membership',
    rows.map(({ seq, row_no: row }) => ({
      seq,
      problem: { code: 'MEMBERSHIP_OVERLAP', column: 'valid_from', severity: 'warning', args: { row: String(row) } },
    })),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'skip'
     WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND r.seq = ANY($2::int[])`,
    batchId,
    rows.map(({ seq }) => seq),
  )
}

/** The rows of one file a live row or an earlier row of the file already holds the place of, as the file's constraint sees it. */
interface PlaceRule {
  file: string
  entityType: string
  column: string
  /** What the report says of it: by default that the row breaks a rule of the configuration. */
  code?: BatchProblem['code']
  /** The row's place, over `r`, and the same over the other row `o` of the file. */
  key: (row: string) => string
  /** Null: one key, one row, whatever else the rows say. Files of any size. */
  overlaps: ((a: string, b: string) => string) | null
  live: string
}

const rowResource = (row: string): string =>
  `coalesce((SELECT t.target_id FROM ${STAGING} t WHERE t.batch_id = ${row}.batch_id AND t.entity_type = 'resource'
             AND t.external_id = ${row}.normalized->>'resource_id' LIMIT 1),
            (SELECT x.entity_id::uuid FROM import_external_ref x WHERE x.source_id = $2::uuid AND x.entity_type = 'resource'
             AND x.external_id = ${row}.normalized->>'resource_id'))`
const scopeOf = (row: string): string => `coalesce(${rowResource(row)}, '00000000-0000-0000-0000-000000000000'::uuid)`
const datesOf = (row: string): string =>
  `daterange((${row}.normalized->>'date_from')::date, (${row}.normalized->>'date_to')::date, '[]')`
const timesOf = (row: string): string =>
  `tstzrange((${row}.normalized->>'starts_at')::timestamptz, (${row}.normalized->>'ends_at')::timestamptz, '[)')`

const PLACE_RULES: readonly PlaceRule[] = [
  {
    file: 'discount_codes',
    entityType: 'discount_code',
    column: 'code',
    key: (row) => `lower(${row}.normalized->>'code')`,
    // Adoption has already taken a code that is live here.
    overlaps: null,
    live: 'false',
  },
  {
    file: 'billing_documents',
    entityType: 'billing_document',
    column: 'number',
    code: 'DOCUMENT_NUMBER_REPEATED',
    key: (row) => `${row}.normalized->>'number'`,
    // Adoption has already taken a number that is live here.
    overlaps: null,
    live: 'false',
  },
  {
    file: 'opening_hours',
    entityType: 'opening_schedule',
    column: 'valid_from',
    key: scopeOf,
    overlaps: (a, b) =>
      `${a}.external_id <> ${b}.external_id AND ${a}.normalized->>'valid_from' = ${b}.normalized->>'valid_from'`,
    live: 'false',
  },
  {
    file: 'opening_exceptions',
    entityType: 'opening_exception',
    column: 'date_from',
    key: scopeOf,
    overlaps: (a, b) => `${datesOf(a)} && ${datesOf(b)}`,
    live: `EXISTS (SELECT 1 FROM catalogue_opening_exception l
                   WHERE l.centre_id = r.centre_id AND l.deleted_at IS NULL AND l.id <> r.target_id
                     AND coalesce(l.resource_id, '00000000-0000-0000-0000-000000000000'::uuid) = ${scopeOf('r')}
                     AND daterange(l.date_from, l.date_to, '[]') && ${datesOf('r')})`,
  },
  {
    file: 'closures',
    entityType: 'resource_closure',
    column: 'starts_at',
    key: rowResource,
    overlaps: (a, b) => `${timesOf(a)} && ${timesOf(b)}`,
    live: `EXISTS (SELECT 1 FROM catalogue_resource_closure l
                   WHERE l.centre_id = r.centre_id AND l.deleted_at IS NULL AND l.id <> r.target_id
                     AND l.resource_id = ${rowResource('r')} AND tstzrange(l.starts_at, l.ends_at, '[)') && ${timesOf('r')})`,
  },
]

/**
 * G1: every row but the first of one key. 50 000 documents compared row against row kept check busy for over half an hour, and
 * the planner's guess at a file's rows is too low for it to choose a hash by itself.
 */
const repeatedKeySql = (file: string, key: (row: string) => string): string =>
  `SELECT seq, external_id FROM (
     SELECT r.seq, r.external_id, row_number() OVER (PARTITION BY ${key('r')} ORDER BY r.seq) AS nth
     FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = '${file}' AND r.plan = 'create' AND $2::uuid IS NOT NULL
       AND ${key('r')} IS NOT NULL
   ) ranked WHERE nth > 1`

/** Class S files whose constraints would otherwise refuse a whole chunk at commit (design §8.2): a skip, by row, here. */
const findTakenPlaces = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  for (const { file, entityType, column, code = 'CONFIG_INVALID', key, overlaps, live } of PLACE_RULES) {
    const rows = await tx.$queryRawUnsafe<{ seq: number; external_id: string | null }[]>(
      overlaps === null
        ? repeatedKeySql(file, key)
        : `SELECT r.seq, r.external_id FROM ${STAGING} r
           WHERE r.batch_id = $1::uuid AND r.file = '${file}' AND r.plan = 'create' AND $2::uuid IS NOT NULL
             AND (${live} OR EXISTS (
               SELECT 1 FROM ${STAGING} o
               WHERE o.batch_id = r.batch_id AND o.file = r.file AND o.seq < r.seq AND o.plan = 'create'
                 AND ${key('o')} = ${key('r')} AND ${overlaps('o', 'r')}))`,
      batchId,
      sourceId,
    )
    const ids = rows.map((row) => row.external_id)
    const all = await tx.$queryRawUnsafe<{ seq: number }[]>(
      `SELECT seq FROM ${STAGING} WHERE batch_id = $1::uuid AND file = '${file}' AND plan = 'create' AND external_id = ANY($2::text[])`,
      batchId,
      ids,
    )
    await addProblems(
      tx,
      batchId,
      entityType,
      all.map(({ seq }) => ({ seq, problem: { code, column, severity: 'skip' } })),
    )
    await tx.$executeRawUnsafe(
      `UPDATE ${STAGING} SET plan = 'skip' WHERE batch_id = $1::uuid AND file = '${file}' AND seq = ANY($2::int[])`,
      batchId,
      all.map(({ seq }) => seq),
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

/** The second row of one person takes the first's target, whatever that became; on a re-run its ref reads as any other's. */
const pointDuplicates = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET target_id = first.target_id
     FROM ${STAGING} first
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.normalized->>'_duplicate_of' IS NOT NULL
       AND first.batch_id = r.batch_id AND first.file = r.file AND first.external_id = r.normalized->>'_duplicate_of'`,
    batchId,
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = CASE WHEN x.checksum = r.checksum THEN 'unchanged' ELSE 'update' END
     FROM import_external_ref x
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.normalized->>'_duplicate_of' IS NOT NULL
       AND x.source_id = $2::uuid AND x.entity_type = 'customer_profile' AND x.external_id = r.external_id`,
    batchId,
    sourceId,
  )
}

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

const BOOKER = resolvedTarget('customer_profile', 'customer_id', '$2')
const BOOKED_ACTIVITY = resolvedTarget('activity', 'activity_id', '$2')

/**
 * Review H5: a changed row writes time, court, status and money (design §5.3), and neither booker nor activity: the order, what
 * it owes and what was paid hang on the first, and they can't follow one row of an order. Told apart by who it resolves to, so a
 * new source id for the same person changes nothing. A booking the source cancelled owes nothing, so it can stay where it is.
 */
const findPartyChanged = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number; customer: boolean; activity: boolean }[]>(
    `SELECT r.seq, b.booker_profile_id <> ${BOOKER} AS customer, b.activity_id <> ${BOOKED_ACTIVITY} AS activity
     FROM ${STAGING} r JOIN booking b ON b.id = r.target_id
     WHERE r.batch_id = $1::uuid AND r.file = 'bookings' AND r.plan = 'update' AND r.normalized->>'status' <> 'cancelled'`,
    batchId,
    sourceId,
  )
  const problem = (column: string): CheckProblem => ({
    code: 'BOOKING_PARTY_CHANGED',
    column,
    severity: 'blocker',
  })
  await addProblems(
    tx,
    batchId,
    'booking',
    rows.flatMap(({ seq, customer, activity }) => [
      ...(customer ? [{ seq, problem: problem('customer_id') }] : []),
      ...(activity ? [{ seq, problem: problem('activity_id') }] : []),
    ]),
  )
}

/**
 * Design §8.1: against the state this load leaves, through the court the row resolves to. Only a row that writes a place can
 * collide: a row kept or unchanged writes nothing. A live booking this load changes or cancels leaves its place, so it doesn't
 * count: where a changed one ends up is `findBookingOverlaps`'s, among the file's rows. What stays is another booking a person
 * has to settle, and that blocks. `bookings.prepare` applies the changes and the cancellations first, so `commit` agrees.
 */
const findLiveOverlaps = async (
  tx: TenantTx,
  { batchId, centreId, sourceId }: BatchScope,
  fullExport: boolean,
): Promise<void> => {
  const deleted = fullExport
    ? `UNION ALL
       SELECT d.id FROM import_external_ref x
       JOIN booking d ON d.id::text = x.entity_id
       WHERE x.source_id = $3::uuid AND x.entity_type = 'booking'::import_entity_type
         AND ${followsSource('d')} AND d.status NOT IN ('cancelled', 'expired', 'completed', 'no_show')
         AND NOT EXISTS (SELECT 1 FROM ${STAGING} g
                         WHERE g.batch_id = $1::uuid AND g.entity_type = 'booking' AND g.external_id = x.external_id)`
    : ''
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `WITH leaving AS (
       SELECT m.target_id AS id FROM ${STAGING} m
       WHERE m.batch_id = $1::uuid AND m.file = 'bookings' AND m.plan = 'update'
       ${deleted})
     SELECT DISTINCT r.seq FROM ${STAGING} r
     ${resolvedJoin('court', 'resource', 'resource_id', '$3')}
     JOIN booking b ON b.centre_id = $2::uuid AND b.resource_id = court.id AND b.id <> r.target_id
       AND b.status NOT IN ('cancelled', 'expired') AND b.origin <> 'imported_history' AND b.deleted_at IS NULL
       AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(
             (r.normalized->>'starts_at')::timestamptz, (r.normalized->>'ends_at')::timestamptz, '[)')
     WHERE r.batch_id = $1::uuid AND r.file = 'bookings' AND r.plan IN ('create', 'update')
       AND r.normalized->>'_future' = 'true' AND r.normalized->>'status' = 'upcoming'
       AND (r.normalized->>'starts_at')::timestamptz < (r.normalized->>'ends_at')::timestamptz
       AND NOT EXISTS (SELECT 1 FROM leaving l WHERE l.id = b.id)`,
    batchId,
    centreId,
    sourceId,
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

/**
 * An order owes as its one customer (`Order.customerProfileId`), so a future booking in another customer's order would owe, and
 * be claimed, under the wrong person. Compared after duplicates share a target, among this batch's rows and against the order the
 * ref already holds, so a final load naming only one row of an order is read as well. A customer resolves through a ref too. A
 * past-only order owes nothing, so the first customer may keep it.
 */
const findOrdersOfTwoCustomers = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `WITH rows AS (
       SELECT r.seq, r.plan, r.normalized->>'order_id' AS source_order, r.normalized->>'status' AS status, ${BOOKER} AS profile
       FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'bookings' AND r.normalized->>'order_id' IS NOT NULL
         AND r.plan IN ('create', 'update', 'unchanged'))
     SELECT r.seq FROM rows r
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'order'::import_entity_type
       AND x.external_id = r.source_order
     LEFT JOIN sales_order o ON o.id = x.entity_id::uuid
     WHERE r.status = 'upcoming' AND (
       r.source_order IN (SELECT source_order FROM rows GROUP BY source_order HAVING count(DISTINCT profile) > 1)
       OR (r.plan = 'create' AND o.customer_profile_id <> r.profile))`,
    batchId,
    sourceId,
  )
  await addProblems(
    tx,
    batchId,
    'booking',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'ORDER_OF_TWO_CUSTOMERS', column: 'order_id', severity: 'blocker' },
    })),
  )
}

/**
 * Plan M30, design §7.3: a debt lives on the order of the past booking it names, and it owes under that order's one customer. A
 * future booking carries what it still owes itself, also one a final load found played, so a row naming one would count it twice.
 * Another customer's booking would owe, and block online booking, under the wrong person. Who holds the order, as
 * `bookings.prepare` will decide it: the booking's live order, else the source order's ref, else the first row of that source order.
 */
const findDebtBookings = async (tx: TenantTx, { batchId, sourceId }: BatchScope): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     LEFT JOIN ${STAGING} s ON s.batch_id = r.batch_id AND s.entity_type = 'booking'
       AND s.external_id = r.normalized->>'booking_id'
     ${resolvedJoin('debt_booking', 'booking', 'booking_id', '$2')}
     LEFT JOIN booking b ON b.id = debt_booking.id
     LEFT JOIN sales_order lo ON lo.id = b.order_id
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'order'::import_entity_type
       AND x.external_id = s.normalized->>'order_id'
     LEFT JOIN sales_order ro ON ro.id = x.entity_id::uuid
     LEFT JOIN LATERAL (
       SELECT f.normalized->>'customer_id' AS customer FROM ${STAGING} f
       WHERE f.batch_id = r.batch_id AND f.entity_type = 'booking'
         AND (f.seq = s.seq OR f.normalized->>'order_id' = s.normalized->>'order_id')
         AND f.plan IN ('create', 'update', 'unchanged')
       ORDER BY f.seq LIMIT 1) first ON true
     LEFT JOIN LATERAL (
       SELECT c.target_id AS id FROM ${STAGING} c
       WHERE c.batch_id = r.batch_id AND c.entity_type = 'customer_profile' AND c.external_id = first.customer LIMIT 1) staged ON true
     LEFT JOIN import_external_ref y ON y.source_id = $2::uuid AND y.entity_type = 'customer_profile'::import_entity_type
       AND y.external_id = first.customer
     WHERE r.batch_id = $1::uuid AND r.entity_type = 'debt' AND r.plan = 'create' AND r.normalized->>'booking_id' IS NOT NULL
       AND (s.normalized->>'status' = 'upcoming' OR b.origin = 'imported'
            OR coalesce(lo.customer_profile_id, ro.customer_profile_id, staged.id, y.entity_id::uuid) IS DISTINCT FROM ${DEBTOR})`,
    batchId,
    sourceId,
  )
  await addProblems(
    tx,
    batchId,
    'debt',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'DEBT_BOOKING_INVALID', column: 'booking_id', severity: 'blocker' },
    })),
  )
}

const DELETIONS: readonly (Pick<BatchProblem, 'code' | 'severity'> & { entityType: string; file: string })[] = [
  { entityType: 'booking', file: 'bookings', code: 'DELETED_BOOKING_CANCELLED', severity: 'warning' },
  { entityType: 'customer_profile', file: 'customers', code: 'DELETED_CUSTOMER_KEPT', severity: 'warning' },
  { entityType: 'credit_balance', file: 'credit_balances', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'debt', file: 'debts', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'gift_voucher', file: 'gift_vouchers', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'pass', file: 'passes', code: 'DELETED_MONEY_ROW', severity: 'blocker' },
  { entityType: 'membership', file: 'memberships', code: 'DELETED_MEMBERSHIP_KEPT', severity: 'warning' },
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
        ? `AND EXISTS (SELECT 1 FROM booking b WHERE b.id::text = x.entity_id AND ${followsSource('b')}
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
  options: { fullExport: boolean; stagedFiles: readonly string[]; cutoverAt: Date },
): Promise<BatchProblem[]> => {
  const { batchId } = scope
  await followRefs(tx, scope)
  await followMerges(tx, batchId)
  await settleOwners(tx, scope)
  await adoptConfig(tx, scope)
  await settleAdoptedVouchers(tx, batchId)
  await settleSettings(tx, batchId)
  await adoptProfiles(tx, scope)
  await tx.$executeRawUnsafe(`UPDATE ${STAGING} r SET plan = 'create' WHERE r.batch_id = $1::uuid AND ${OPEN}`, batchId)
  await dropPresetNotes(tx, batchId)
  await findSportsAlsoLive(tx, scope)
  await pointDuplicates(tx, scope)
  await findTakenPlaces(tx, scope)
  await settleAppendOnly(tx, scope, options.cutoverAt)
  await settleMemberships(tx, scope)
  await findTakenNumbers(tx, scope)
  await findPartyChanged(tx, scope)
  await findLiveOverlaps(tx, scope, options.fullExport)
  await findOrdersOfTwoCustomers(tx, scope)
  await findDebtBookings(tx, scope)
  await findHoldingProblems(tx, scope)
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = NULL WHERE r.batch_id = $1::uuid AND ${HAS_BLOCKER}`,
    batchId,
  )
  return options.fullExport ? findDeletions(tx, scope, options.stagedFiles) : []
}
