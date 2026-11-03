import { ANONYMISED_NAME } from '../../customer-data/config'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  insertRefs,
  instantCell,
  refreshRefs,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'customers'
const ENTITY = 'customer_profile'
const NUMERIC_NUMBER = `'^[0-9]{1,9}$'`
/** Design §10.2: the `customer_profile_block` CHECK holds a reason to 200 characters; the format's file allows more. */
const BLOCK_REASON_MAX = 200
const BLOCK_REASON_FALLBACK = 'Import'

const ANONYMISED = `${cell('anonymised_at')} IS NOT NULL`
const IS_DUPLICATE = `${cell('_duplicate_of')} IS NOT NULL`
const IS_BLOCKED = `(${cell('blocked_at')} IS NOT NULL OR ${cell('block_reason')} IS NOT NULL)`
const BLOCKED_AT = `CASE WHEN ${IS_BLOCKED} THEN coalesce(${instantCell('blocked_at')}, $5::timestamptz) END`
const BLOCK_REASON = `CASE WHEN ${IS_BLOCKED} THEN left(coalesce(${cell('block_reason')}, '${BLOCK_REASON_FALLBACK}'), ${String(BLOCK_REASON_MAX)}) END`
const BLOCKED_BY = `CASE WHEN ${IS_BLOCKED} THEN $6::uuid END`
/** Design §10.3: when someone was last seen is theirs, so an anonymised row of the source brings none (review of a4d6416a M1). */
const LAST_VISIT = `CASE WHEN ${ANONYMISED} THEN NULL ELSE ${instantCell('last_visit_at')} END`
/** A live holder of this e-mail other than this profile: `customer_profile_email_live` allows one (design §10.1). */
const EMAIL_FREE = `NOT EXISTS (SELECT 1 FROM customer_profile o
                                WHERE o.centre_id = r.centre_id AND o.email_normalized = ${cell('email')}
                                  AND o.merged_into_id IS NULL AND o.id <> p.id)`

/** The chunk's parameters, then the cutover and the acting staff member (design §3.4). */
const blockParams = (ctx: StepContext): readonly [Date, string] => [ctx.cutoverAt, ctx.manifest.actingStaffMemberId]

/**
 * Plan P8, M7: the sequence moves past the file's highest number before any blank row takes `nextval`, or a walk-in's number
 * could equal an imported one further down the file. Never back, and again at the close for re-runs.
 */
export const advanceCustomerNumbers = async (tx: TenantTx, batchId: string): Promise<void> => {
  const [row] = await tx.$queryRawUnsafe<{ highest: string | null }[]>(
    `SELECT max((r.normalized->>'customer_number')::bigint)::text AS highest FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.normalized->>'customer_number' ~ ${NUMERIC_NUMBER}`,
    batchId,
  )
  if (row?.highest) await tx.$executeRawUnsafe(`SELECT app_import_advance_customer_number($1::bigint)`, row.highest)
}

const insertProfiles = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO customer_profile (id, centre_id, customer_number, email_normalized, phone_e164, phone_raw, language,
                                   blocked_at, block_reason, blocked_by_staff_id, last_activity_at, imported_last_visit_at,
                                   anonymised_at, deleted_at, created_at, updated_at)
     SELECT r.target_id, r.centre_id,
            CASE WHEN ${ANONYMISED} THEN 'anon-' || r.target_id::text
                 ELSE coalesce(${cell('customer_number')}, nextval('customer_number_seq')::text) END,
            ${cell('email')}, ${cell('phone')}, ${cell('phone_raw')}, coalesce(${cell('language')}, $4)::language,
            ${BLOCKED_AT}, ${BLOCK_REASON}, ${BLOCKED_BY}, ${LAST_VISIT}, ${LAST_VISIT}, ${instantCell('anonymised_at')},
            ${instantCell('anonymised_at')}, coalesce(${instantCell('created_at')}, $5::timestamptz), now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])}`,
    ctx.batchId,
    from,
    to,
    ctx.defaultLanguage,
    ...blockParams(ctx),
  )

/** Design §10.3: an anonymised row comes through the fixed label, like one anonymised here. */
const labelled = (ctx: StepContext, part: 'firstName' | 'lastName', column: string): string =>
  `CASE WHEN ${ANONYMISED} THEN '${ANONYMISED_NAME[ctx.defaultLanguage][part]}' ELSE coalesce(${cell(column)}, '') END`

const insertSelfPersons = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO customer_person (id, centre_id, customer_profile_id, relation, first_name, last_name, date_of_birth,
                                  created_at, updated_at)
     SELECT gen_random_uuid(), r.centre_id, r.target_id, 'self', ${labelled(ctx, 'firstName', 'first_name')},
            ${labelled(ctx, 'lastName', 'last_name')}, ${dateCell('date_of_birth')},
            coalesce(${instantCell('created_at')}, $4::timestamptz), now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])}`,
    ctx.batchId,
    from,
    to,
    ctx.cutoverAt,
  )

/** An unclaimed and untouched profile follows the source (design §5.3): every column, with the same e-mail rule. */
const updateProfiles = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE customer_profile p
     SET customer_number = CASE WHEN ${ANONYMISED} THEN 'anon-' || p.id::text
                                ELSE coalesce(${cell('customer_number')}, p.customer_number) END,
         email_normalized = CASE WHEN ${ANONYMISED} THEN NULL WHEN ${EMAIL_FREE} THEN ${cell('email')} ELSE p.email_normalized END,
         phone_e164 = ${cell('phone')}, phone_raw = ${cell('phone_raw')},
         language = coalesce(${cell('language')}, p.language::text, $4)::language,
         blocked_at = ${BLOCKED_AT}, block_reason = ${BLOCK_REASON}, blocked_by_staff_id = ${BLOCKED_BY},
         last_activity_at = CASE WHEN ${ANONYMISED} THEN NULL ELSE coalesce(${LAST_VISIT}, p.last_activity_at) END,
         imported_last_visit_at = CASE WHEN ${ANONYMISED} THEN NULL ELSE coalesce(${LAST_VISIT}, p.imported_last_visit_at) END,
         anonymised_at = ${instantCell('anonymised_at')}, deleted_at = ${instantCell('anonymised_at')},
         updated_at = now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['update'])} AND NOT ${IS_DUPLICATE} AND p.id = r.target_id
       AND p.user_account_id IS NULL AND p.updated_by IS NULL AND p.merged_into_id IS NULL`,
    ctx.batchId,
    from,
    to,
    ctx.defaultLanguage,
    ...blockParams(ctx),
  )

const updatePersons = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE customer_person s
     SET first_name = ${labelled(ctx, 'firstName', 'first_name')}, last_name = ${labelled(ctx, 'lastName', 'last_name')},
         date_of_birth = ${dateCell('date_of_birth')}, updated_at = now()
     FROM ${STAGING} r JOIN customer_profile p ON p.id = r.target_id
     WHERE ${inChunk(FILE, ['update'])} AND NOT ${IS_DUPLICATE} AND s.customer_profile_id = p.id AND s.relation = 'self'
       AND p.user_account_id IS NULL AND p.updated_by IS NULL AND p.merged_into_id IS NULL`,
    ctx.batchId,
    from,
    to,
  )

/** Gaps of a profile that is ours: an adopted one, or one claimed or edited (design §5.3, §10.1). Nothing is overwritten. */
const OURS = `(r.plan = 'adopt' OR p.user_account_id IS NOT NULL OR p.updated_by IS NOT NULL)`

const fillProfileGaps = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE customer_profile p
     SET email_normalized = coalesce(p.email_normalized, CASE WHEN ${EMAIL_FREE} THEN ${cell('email')} END),
         phone_raw = CASE WHEN p.phone_e164 IS NULL THEN ${cell('phone_raw')} ELSE p.phone_raw END,
         phone_e164 = coalesce(p.phone_e164, ${cell('phone')}),
         last_activity_at = coalesce(p.last_activity_at, ${instantCell('last_visit_at')}),
         imported_last_visit_at = greatest(p.imported_last_visit_at, ${instantCell('last_visit_at')}),
         updated_at = now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['adopt', 'update'])} AND NOT ${IS_DUPLICATE} AND ${OURS} AND p.id = r.target_id
       AND p.anonymised_at IS NULL AND p.merged_into_id IS NULL AND NOT (${ANONYMISED})
       AND ((p.email_normalized IS NULL AND ${cell('email')} IS NOT NULL AND ${EMAIL_FREE})
            OR (p.phone_e164 IS NULL AND ${cell('phone')} IS NOT NULL)
            OR (p.last_activity_at IS NULL AND ${cell('last_visit_at')} IS NOT NULL)
            OR ${instantCell('last_visit_at')} > coalesce(p.imported_last_visit_at, '-infinity'::timestamptz))`,
    ctx.batchId,
    from,
    to,
  )

const fillPersonGaps = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE customer_person s
     SET date_of_birth = ${dateCell('date_of_birth')}, updated_at = now()
     FROM ${STAGING} r JOIN customer_profile p ON p.id = r.target_id
     WHERE ${inChunk(FILE, ['adopt', 'update'])} AND NOT ${IS_DUPLICATE} AND ${OURS}
       AND s.customer_profile_id = p.id AND s.relation = 'self' AND s.date_of_birth IS NULL
       AND ${cell('date_of_birth')} IS NOT NULL AND p.anonymised_at IS NULL AND p.merged_into_id IS NULL`,
    ctx.batchId,
    from,
    to,
  )

/**
 * Design §10.1, §10.2, §5.3. A new profile with one `self` person, password-less and with no account: the claim is the
 * existing path. A row of one person twice writes only its ref, because `check` merged its values into the first row. Refs
 * of every source id, so credit and bookings add up. Never a Keycloak call, never a mail (§9).
 */
export const customersStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  prepare: async (tx, ctx) => {
    await advanceCustomerNumbers(tx, ctx.batchId)
    return addCounts()
  },
  commit: async (tx, ctx, from, to) => {
    const profiles = await insertProfiles(tx, ctx, from, to)
    const persons = await insertSelfPersons(tx, ctx, from, to)
    const updatedProfiles = await updateProfiles(tx, ctx, from, to)
    const updatedPersons = await updatePersons(tx, ctx, from, to)
    const filledProfiles = await fillProfileGaps(tx, ctx, from, to)
    const filledPersons = await fillPersonGaps(tx, ctx, from, to)
    const refs = await insertRefs(tx, ctx, FILE, ENTITY, from, to)
    const refreshed = await refreshRefs(tx, ctx, FILE, ENTITY, from, to)
    return addCounts({
      inserted: profiles + persons,
      updated: updatedProfiles + updatedPersons + filledProfiles + filledPersons,
      refs: refs + refreshed,
    })
  },
  verify: verifyByRefs(FILE, ENTITY, 'customer_profile'),
}
