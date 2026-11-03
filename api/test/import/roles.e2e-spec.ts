import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { asApp, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const { jih, sever } = CENTRE_IDS
const CUSTOMER = PEOPLE_IDS.jihCustomer
const STAGING = 'import_staging.row'
const IMPORT_TABLES = ['import_source', 'import_batch', 'import_external_ref', 'imported_payment', 'import_tombstone']
const WRITES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE']
const STAGING_READABLE_BY_APP = [
  'batch_id',
  'centre_id',
  'entity_type',
  'seq',
  'external_id',
  'target_id',
  'subject_id',
]
const RLS_VIOLATION = /row-level security policy/
const DENIED = /permission denied/

/** What each role can do, inherited rights included: `updates` are the columns it may set without a table-wide UPDATE. */
const RIGHTS: Record<string, Record<string, { privileges: string[]; updates?: string[] }>> = {
  bts_app: {
    import_source: { privileges: ['SELECT'] },
    import_batch: { privileges: [] },
    import_external_ref: { privileges: ['SELECT', 'DELETE'], updates: ['entity_id', 'updated_at'] },
    imported_payment: {
      privileges: ['SELECT'],
      updates: ['customer_profile_id', 'method_label', 'reference', 'updated_at'],
    },
    import_tombstone: { privileges: ['SELECT', 'INSERT'] },
    [STAGING]: { privileges: ['DELETE'] },
  },
  // Its own grants of plan P4, plus what it inherits from bts_app.
  bts_import: {
    import_source: { privileges: ['SELECT'], updates: ['archived_at', 'updated_at'] },
    import_batch: { privileges: ['SELECT', 'UPDATE'] },
    import_external_ref: { privileges: WRITES },
    imported_payment: {
      privileges: ['SELECT', 'INSERT'],
      updates: ['customer_profile_id', 'method_label', 'reference', 'updated_at'],
    },
    import_tombstone: { privileges: ['SELECT', 'INSERT', 'DELETE'] },
    [STAGING]: { privileges: ['SELECT', 'UPDATE', 'DELETE'] },
  },
  bts_platform: Object.fromEntries([...IMPORT_TABLES, STAGING].map((table) => [table, { privileges: WRITES }])),
}

/**
 * Data-migration design §4, plan P3, P4: what `bts_import` may do, what the runtime may do, and that the membership gives
 * `bts_platform` nothing. Read from the catalog, so it runs the same on PGlite and on real PostgreSQL. Only
 * test/pg/import-role.e2e-spec.ts can prove `SET ROLE` itself: PGlite's session is a superuser.
 */
describe('The bts_import role', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let batch: { id: string; sourceId: string }

  /** As the import role with a centre set: what `ImportDb.step` will do. */
  const asImport = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_import`
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return fn(tx)
    })

  const refInsert = (tx: OwnerTx, centreId: string, externalId: string) => tx.$executeRaw`
    INSERT INTO import_external_ref
      (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
    VALUES (${centreId}::uuid, ${batch.sourceId}::uuid, ${batch.id}::uuid, 'customer_profile', ${externalId},
            ${CUSTOMER}, ${'a'.repeat(64)}, now())`
  const paymentInsert = (tx: OwnerTx) => tx.$executeRaw`
    INSERT INTO imported_payment
      (id, centre_id, customer_profile_id, import_batch_id, paid_at, amount_minor, currency, updated_at)
    VALUES (${randomUUID()}::uuid, ${jih}::uuid, ${CUSTOMER}::uuid, ${batch.id}::uuid, now(), 5000, 'CZK', now())`

  const stagedRow = (tx: OwnerTx, centreId: string, seq: number) => tx.$executeRaw`
    INSERT INTO import_staging.row (batch_id, centre_id, entity_type, seq, file, row_no, raw)
    VALUES (${batch.id}::uuid, ${centreId}::uuid, 'customer_profile', ${seq}, 'customers', ${seq}, '{"name":"x"}'::jsonb)`

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    batch = await inCentre(db, jih, async (tx) => {
      const source = await tx.importSource.create({ data: { centreId: jih, system: 'csv', label: 'roles' } })
      const grant = await tx.supportGrant.create({ data: { centreId: jih, reason: 'roles spec' } })
      const row = await tx.importBatch.create({
        data: { centreId: jih, sourceId: source.id, supportGrantId: grant.id, cutoverAt: new Date() },
      })
      return { id: row.id, sourceId: source.id }
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the role itself', () => {
    it('bts_import lacks BYPASSRLS, cannot log in and is no superuser', async () => {
      expect(
        await db.$queryRaw`
          SELECT rolbypassrls, rolcanlogin, rolsuper FROM pg_roles WHERE rolname = 'bts_import'`,
      ).toEqual([{ rolbypassrls: false, rolcanlogin: false, rolsuper: false }])
    })

    it('bts_platform holds it to SET ROLE only, and it inherits bts_app', async () => {
      expect(
        await db.$queryRaw`
          SELECT r.rolname::text AS role, m.rolname::text AS member, a.inherit_option, a.set_option
          FROM pg_auth_members a JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
          WHERE 'bts_import' IN (r.rolname, m.rolname) ORDER BY role`,
      ).toEqual([
        { role: 'bts_app', member: 'bts_import', inherit_option: true, set_option: true },
        { role: 'bts_import', member: 'bts_platform', inherit_option: false, set_option: true },
      ])
    })

    it('bts_platform gains nothing from bts_app', async () => {
      expect(
        await db.$queryRaw`
          SELECT has_table_privilege('bts_platform', 'document', 'UPDATE') AS document_update,
                 has_table_privilege('bts_platform', 'audit_log_entry', 'DELETE') AS audit_delete,
                 pg_has_role('bts_platform', 'bts_app', 'USAGE') AS uses_app,
                 pg_has_role('bts_platform', 'bts_import', 'USAGE') AS uses_import`,
      ).toEqual([{ document_update: false, audit_delete: false, uses_app: false, uses_import: false }])
    })

    it('no import table reads as append-only', async () => {
      const tables = await tenantTableNames(db)
      expect(tables.filter((table) => IMPORT_TABLES.includes(table.name)).map((table) => table.appendOnly)).toEqual(
        IMPORT_TABLES.map(() => false),
      )
    })
  })

  describe('plan P4, row by row', () => {
    const rows = Object.entries(RIGHTS).flatMap(([role, tables]) =>
      Object.entries(tables).map(([table, rights]) => ({ role, table, ...rights })),
    )

    it.each(rows)('$role on $table', async ({ role, table, privileges, updates: columns }) => {
      const held = await db.$queryRaw<{ privilege: string }[]>`
        SELECT p AS privilege FROM unnest(${WRITES}::text[]) WITH ORDINALITY AS t(p, n)
        WHERE has_table_privilege(${role}, ${table}::regclass, p) ORDER BY n`
      expect(held.map((row) => row.privilege)).toEqual(privileges)
      if (privileges.includes('UPDATE')) return
      const updates = await db.$queryRaw<{ column: string }[]>`
        SELECT a.attname::text AS column FROM pg_attribute a
        WHERE a.attrelid = ${table}::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND has_column_privilege(${role}, a.attrelid, a.attnum, 'UPDATE')
        ORDER BY a.attname`
      expect(updates.map((row) => row.column)).toEqual([...(columns ?? [])].sort())
    })

    it('bts_app reads only the erasure columns of staging, and bts_import uses its schema', async () => {
      const readable = await db.$queryRaw<{ column: string }[]>`
        SELECT a.attname::text AS column FROM pg_attribute a
        WHERE a.attrelid = ${STAGING}::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND has_column_privilege('bts_app', a.attrelid, a.attnum, 'SELECT')
        ORDER BY a.attnum`
      expect(readable.map((row) => row.column)).toEqual(STAGING_READABLE_BY_APP)
      expect(
        await db.$queryRaw`
          SELECT has_schema_privilege('bts_app', 'import_staging', 'USAGE') AS app,
                 has_schema_privilege('bts_import', 'import_staging', 'USAGE') AS import,
                 has_schema_privilege('bts_platform', 'import_staging', 'USAGE') AS platform,
                 has_schema_privilege('bts_import', 'import_staging', 'CREATE') AS import_create`,
      ).toEqual([{ app: true, import: true, platform: true, import_create: false }])
      // G1 review: no MAINTAIN, which would allow VACUUM FULL of the shared table; ANALYZE only through the owner's function.
      expect(
        await db.$queryRaw`
          SELECT has_table_privilege('bts_import', ${STAGING}, 'MAINTAIN') AS maintain,
                 has_function_privilege('bts_import', 'app_import_analyze_staging()', 'EXECUTE') AS import_analyze,
                 has_function_privilege('bts_app', 'app_import_analyze_staging()', 'EXECUTE') AS app_analyze,
                 has_function_privilege('bts_platform', 'app_import_analyze_staging()', 'EXECUTE') AS platform_analyze`,
      ).toEqual([{ maintain: false, import_analyze: true, app_analyze: false, platform_analyze: false }])
    })
  })

  describe('in a transaction', () => {
    it('bts_app reads of a batch only which source it belongs to', async () => {
      await expect(asApp(db, jih, (tx) => tx.$queryRaw`SELECT counts FROM import_batch`)).rejects.toThrow(DENIED)
      await expect(asApp(db, jih, (tx) => tx.$queryRaw`SELECT id, source_id FROM import_batch`)).resolves.toBeDefined()
    })

    it('bts_app cannot insert import_external_ref', async () => {
      await expect(asApp(db, jih, (tx) => refInsert(tx, jih, 'app-1'))).rejects.toThrow(DENIED)
    })

    it('bts_app cannot insert imported_payment', async () => {
      await expect(asApp(db, jih, paymentInsert)).rejects.toThrow(DENIED)
    })

    it("bts_app cannot read staging's raw, and reads its own columns", async () => {
      await inCentre(db, jih, (tx) => stagedRow(tx, jih, 1))
      await expect(asApp(db, jih, (tx) => tx.$queryRaw`SELECT raw FROM import_staging.row`)).rejects.toThrow(DENIED)
      expect(await asApp(db, jih, (tx) => tx.$queryRaw`SELECT seq FROM import_staging.row WHERE seq = 1`)).toEqual([
        { seq: 1 },
      ])
    })

    it('bts_import inserts them', async () => {
      await asImport(jih, async (tx) => {
        await refInsert(tx, jih, 'import-1')
        await paymentInsert(tx)
      })
      const rows = await inCentre(db, jih, async (tx) => ({
        refs: await tx.externalRef.count({ where: { externalId: 'import-1' } }),
        payments: await tx.importedPayment.count({ where: { importBatchId: batch.id } }),
      }))
      expect(rows).toEqual({ refs: 1, payments: 1 })
    })

    it("refuses a row of another centre, with bts_import's forced RLS", async () => {
      await expect(asImport(sever, (tx) => refInsert(tx, jih, 'wrong-1'))).rejects.toThrow(RLS_VIOLATION)
    })

    it("shows bts_import only this centre's staged rows", async () => {
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${sever}, true)`
        await stagedRow(tx, sever, 2)
      })
      const seen = await asImport(sever, (tx) => tx.$queryRaw`SELECT seq FROM import_staging.row ORDER BY seq`)
      expect(seen).toEqual([{ seq: 2 }])
    })
  })

  describe('app_import_advance_customer_number', () => {
    const NUMBER_BEYOND = 900_000_000
    const advance = (max: number) =>
      asImport(jih, (tx) => tx.$executeRaw`SELECT app_import_advance_customer_number(${max}::bigint)`)
    const lastValue = async (): Promise<bigint> => {
      const [row] = await db.$queryRaw<{ last_value: bigint }[]>`SELECT last_value FROM customer_number_seq`
      return row?.last_value ?? -1n
    }

    it('is EXECUTE for bts_import only', async () => {
      const signature = 'app_import_advance_customer_number(bigint)'
      expect(
        await db.$queryRaw`
          SELECT has_function_privilege('bts_import', ${signature}, 'EXECUTE') AS import,
                 has_function_privilege('bts_app', ${signature}, 'EXECUTE') AS app,
                 has_function_privilege('bts_platform', ${signature}, 'EXECUTE') AS platform`,
      ).toEqual([{ import: true, app: false, platform: false }])
    })

    it('moves the numbers past the highest imported one, and the next number is above it', async () => {
      await advance(NUMBER_BEYOND)
      expect(await lastValue()).toBe(BigInt(NUMBER_BEYOND))
      const [next] = await db.$queryRaw<{ next: bigint }[]>`SELECT nextval('customer_number_seq') AS next`
      expect(next?.next).toBe(BigInt(NUMBER_BEYOND + 1))
    })

    it('never moves them back', async () => {
      const before = await lastValue()
      await advance(100_001)
      expect(await lastValue()).toBe(before)
    })
  })
})
