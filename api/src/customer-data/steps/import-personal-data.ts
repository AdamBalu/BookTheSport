import { ImportEntityType, ImportTombstoneKind } from '../../../generated/prisma'
import { tombstoneHash } from '../../import/tombstones/tombstone-hash'
import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../personal-data.port'

const PROFILE_REFS = ImportEntityType.customer_profile

/**
 * What of a person's rows a source's id can point at. Each line reads `$1`, the profiles. A ref has no FK (ERD Choice 13), so
 * this list is what reaches it. A voucher stays out: someone else may hold it, and its purchaser is cleared anyway. A file
 * that later gets a ref of its own adds its line here.
 */
const OWNED_ROWS = [
  `SELECT '${PROFILE_REFS}' AS entity_type, id::text AS entity_id FROM customer_profile WHERE id = ANY($1::uuid[])`,
  `SELECT 'person', id::text FROM customer_person WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'group_membership', id::text FROM pricing_group_membership WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'booking', id::text FROM booking WHERE booker_profile_id = ANY($1::uuid[])`,
  `SELECT 'order', id::text FROM sales_order WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'visit', a.id::text FROM checkin_attendance a JOIN customer_person p ON p.id = a.person_id
    WHERE p.customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'past_payment', id::text FROM imported_payment WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'pass', id::text FROM product_pass WHERE holder_profile_id = ANY($1::uuid[])`,
  `SELECT 'membership', id::text FROM product_membership WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'ledger_account', id::text FROM ledger_account WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'credit_balance', id::text FROM ledger_account WHERE customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'debt', p.id::text FROM sales_order_due_part p JOIN sales_order o ON o.id = p.order_id
    WHERE o.customer_profile_id = ANY($1::uuid[])`,
  `SELECT 'billing_document', id::text FROM billing_document WHERE subject_profile_id = ANY($1::uuid[])`,
].join(' UNION ALL ')

/**
 * Design §10.3: the staged customer rows of these people, by the target a plan gave them or by a ref's id under its own
 * source, and every row that names them. Columns bts_app may read only (plan P4): never `raw`. Separate statements on
 * purpose: one with an OR, or over a union, read all of staging (measured at 600 000 rows, 168 ms per person, which the
 * nightly job's 200 per transaction can't afford).
 *
 * A document's row stays, first, with only its number and date, through the owner's `app_import_keep_erased_numbers`, since
 * `bts_app` can't read or change `raw`: the closing stage raises its series past that number whatever erasure came between
 * stage and commit (design §7.6, review of a4d6416a H1). It names nobody then, so the delete leaves it.
 */
const KEEP_NUMBERS = `SELECT app_import_keep_erased_numbers($1::uuid[], $2::text[]) AS kept`
const STAGED_BY_TARGET = `
  SELECT r.batch_id, r.external_id FROM import_staging."row" r
  WHERE r.entity_type = '${PROFILE_REFS}' AND r.target_id = ANY($1::uuid[]) AND r.external_id IS NOT NULL`
const STAGED_BY_REF = `
  SELECT r.batch_id, r.external_id FROM unnest($1::uuid[], $2::text[]) AS ref(source_id, external_id)
  JOIN import_batch b ON b.source_id = ref.source_id
  JOIN import_staging."row" r
    ON r.batch_id = b.id AND r.entity_type = '${PROFILE_REFS}' AND r.external_id = ref.external_id`
const DELETE_WHAT_NAMES_THEM = `
  DELETE FROM import_staging."row" r USING unnest($1::uuid[], $2::text[]) AS p(batch_id, external_id)
  WHERE r.batch_id = p.batch_id AND r.subject_id = p.external_id`
const DELETE_THEM = `
  DELETE FROM import_staging."row" r USING unnest($1::uuid[], $2::text[]) AS p(batch_id, external_id)
  WHERE r.batch_id = p.batch_id AND r.entity_type = '${PROFILE_REFS}' AND r.external_id = p.external_id`

interface OwnedRef {
  id: bigint
  sourceId: string
  entityType: ImportEntityType
  externalId: string
  createdAt: Date
  source: { label: string }
}

interface StagedPerson {
  batch_id: string
  external_id: string
}

/**
 * The import's step of an erasure (data migration design §10.3, plan P13). **It runs before `CustomerPersonalData`,** which
 * clears the e-mail the tombstones are made of: `personal-data-steps.module.ts` keeps that order, also for the re-apply after
 * a restore. Refs go, and while a source is unarchived keyed hashes stay in their place, so a re-import doesn't bring the
 * person back.
 *
 * A hash is taken only of a customer's id. The hash names no entity type, and `check` reads it for customer rows, so a
 * booking's id hashed here would hide the customer who has the same id in the old system.
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): the binding passes the key.
 */
export class ImportPersonalData implements PersonalDataStep {
  readonly name = 'import'

  constructor(private readonly tombstoneKey: Buffer) {}

  blockers(): Promise<StepBlocker[]> {
    return Promise.resolve([])
  }

  /** Design §10.3: the source's ids and labels, and the payments made in the old system. */
  async export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    const refs = await this.refsOf(tx, input)
    const importedPayments = await tx.importedPayment.findMany({
      where: { customerProfileId: { in: [...input.profileIds] } },
      select: {
        id: true,
        customerProfileId: true,
        orderId: true,
        paidAt: true,
        amountMinor: true,
        currency: true,
        methodLabel: true,
        reference: true,
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
    })
    return {
      importReferences: refs.map((ref) => ({
        source: ref.source.label,
        entityType: ref.entityType,
        externalId: ref.externalId,
        importedAt: ref.createdAt,
      })),
      importedPayments,
    }
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = [...input.profileIds]
    const refs = await this.refsOf(tx, input)
    const tombstones = await this.writeTombstones(tx, input, refs)
    const stagingRows = await this.deleteStaged(tx, profileIds, refs)
    const deleted = await tx.externalRef.deleteMany({ where: { id: { in: refs.map((ref) => ref.id) } } })
    const payments = await tx.importedPayment.updateMany({
      where: {
        customerProfileId: { in: profileIds },
        OR: [{ methodLabel: { not: null } }, { reference: { not: null } }],
      },
      data: { methodLabel: null, reference: null },
    })
    return {
      importRefs: deleted.count,
      importTombstones: tombstones,
      importStagingRows: stagingRows,
      importedPayments: payments.count,
    }
  }

  /** A centre that never imported pays one read: the nightly job erases by the hundred. */
  private async refsOf(tx: TenantTx, input: PersonalDataInput): Promise<OwnedRef[]> {
    if ((await tx.importSource.count()) === 0) return []
    const owned = await tx.$queryRawUnsafe<{ entity_type: ImportEntityType; entity_id: string }[]>(OWNED_ROWS, [
      ...input.profileIds,
    ])
    const wanted = new Set(owned.map((row) => `${row.entity_type} ${row.entity_id}`))
    // By id alone, with the type checked here: under RLS an enum comparison can't reach an index (`enum_eq` isn't leakproof).
    const refs = await tx.externalRef.findMany({
      where: { entityId: { in: [...new Set(owned.map((row) => row.entity_id))] } },
      select: {
        id: true,
        sourceId: true,
        entityType: true,
        entityId: true,
        externalId: true,
        createdAt: true,
        source: { select: { label: true } },
      },
      orderBy: { id: 'asc' },
    })
    return refs.filter((ref) => wanted.has(`${ref.entityType} ${ref.entityId}`))
  }

  /** Plan P13: per unarchived source, a hash of each customer id of that source and one of each e-mail. None without one. */
  private async writeTombstones(tx: TenantTx, input: PersonalDataInput, refs: readonly OwnedRef[]): Promise<number> {
    const sources = await tx.importSource.findMany({
      where: { archivedAt: null },
      select: { id: true, centreId: true },
    })
    const [first] = sources
    if (!first) return 0
    const profiles = await tx.customerProfile.findMany({
      where: { id: { in: [...input.profileIds] } },
      select: { emailNormalized: true },
    })
    const emails = profiles.flatMap(({ emailNormalized }) => (emailNormalized === null ? [] : [emailNormalized]))
    const { centreId } = first
    const data = sources.flatMap(({ id: sourceId }) => [
      ...refs
        .filter((ref) => ref.sourceId === sourceId && ref.entityType === PROFILE_REFS)
        .map((ref) => ({
          centreId,
          sourceId,
          kind: ImportTombstoneKind.external_id,
          hash: tombstoneHash(this.tombstoneKey, centreId, sourceId, ref.externalId),
        })),
      ...emails.map((email) => ({
        centreId,
        sourceId,
        kind: ImportTombstoneKind.email,
        hash: tombstoneHash(this.tombstoneKey, centreId, sourceId, email),
      })),
    ])
    if (data.length === 0) return 0
    // A re-apply after a restore can find some of them in place.
    const { count } = await tx.importTombstone.createMany({ data, skipDuplicates: true })
    return count
  }

  private async deleteStaged(tx: TenantTx, profileIds: string[], refs: readonly OwnedRef[]): Promise<number> {
    const customers = refs.filter((ref) => ref.entityType === PROFILE_REFS)
    const people = [
      ...(await tx.$queryRawUnsafe<StagedPerson[]>(STAGED_BY_TARGET, profileIds)),
      ...(await tx.$queryRawUnsafe<StagedPerson[]>(
        STAGED_BY_REF,
        customers.map((ref) => ref.sourceId),
        customers.map((ref) => ref.externalId),
      )),
    ]
    if (people.length === 0) return 0
    const batches = people.map((person) => person.batch_id)
    const ids = people.map((person) => person.external_id)
    const [{ kept } = { kept: 0 }] = await tx.$queryRawUnsafe<{ kept: number }[]>(KEEP_NUMBERS, batches, ids)
    const naming = await tx.$executeRawUnsafe(DELETE_WHAT_NAMES_THEM, batches, ids)
    return kept + naming + (await tx.$executeRawUnsafe(DELETE_THEM, batches, ids))
  }
}
