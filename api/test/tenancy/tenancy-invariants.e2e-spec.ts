import { INestApplication } from '@nestjs/common'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedSite } from '../../prisma/seed/site.seed'
import { MapTilesService } from '../../src/apis/map-tiles/map-tiles.service'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { mapTilesFake } from '../mocks/map-tiles.mock'
import { ownerDb } from '../test-db'
import { asApp as asAppIn, inCentre, OwnerTx } from '../utils/centre.utils'

/**
 * The customer profiles identities.seed.ts writes, keyed by their PEOPLE_IDS name, with the account each one links
 * (null = no account). Eva Svobodová is the pricing seed's and John Smith the customers seed's, so they are not here.
 */
const IDENTITY_PROFILES: Readonly<
  Record<Exclude<keyof typeof PEOPLE_IDS, 'evaSvobodova' | 'johnSmith'>, TestUsername | null>
> = {
  jihCustomer: 'test-customer',
  severCustomer: 'test-customer',
  jihTrusted: 'test-customer-trusted',
  jihLimited: 'test-customer-limited',
  jihDebt: 'test-customer-debt',
  jihWatch: 'test-customer-watch',
  jihBlocked: 'test-customer-blocked',
  severBlocked: 'test-customer-blocked',
  jihDup: 'test-customer-dup',
  jihErase: 'test-customer-erase',
  severErase: 'test-customer-erase',
  walkIn: null,
  claimFixture: null,
  martinKratky: null,
}
const identityProfiles = Object.entries(IDENTITY_PROFILES).map(([key, username]) => ({
  id: PEOPLE_IDS[key as keyof typeof IDENTITY_PROFILES],
  username,
}))
/** Profiles with an account signed up, with the terms and privacy consents. */
const SIGN_UP_CONSENT_KINDS = 2

type Tx = OwnerTx

const SEVER_SITE_ID = 'a1b2c3d4-0000-4000-8000-000000000999'
const RLS_VIOLATION = /row-level security policy/
/** Platform tables bts_app may write. Each entry carries its reason. */
const PLATFORM_WRITE_ALLOWLIST: string[] = []
/** Platform-level tables that carry a `centre_id` without being tenant tables (job rows, no RLS; design §8). */
const PLATFORM_TABLE_PREFIX = 'platform_'
/** Platform tables bts_app may not even read (design §6, invariant 3): the snapshot and restore job rows, and the
 * anonymous trial signups (trial design §5.1). */
const BTS_APP_DENIED = ['platform_centre_restore', 'platform_centre_snapshot', 'platform_trial_signup']
const TABLE_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']

/**
 * ADR-0004 / ADR-0010, enforced from the catalog: every future tenant table is covered without editing this spec.
 * A tenant table is any public table (relkind r/p) with a `centre_id` column, except the `platform_*` job tables;
 * every other public table except `_prisma_migrations` is a platform table.
 */
describe('Tenancy invariants', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let tenantTables: string[]
  let platformTables: string[]

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedCentres(db)
    await seedIdentities(db)
    const rows = await db.$queryRaw<{ table_name: string; tenant: boolean }[]>`
      SELECT c.relname::text AS table_name,
        EXISTS (SELECT 1 FROM pg_attribute a
                WHERE a.attrelid = c.oid AND a.attname = 'centre_id' AND NOT a.attisdropped)
          AND NOT starts_with(c.relname::text, ${PLATFORM_TABLE_PREFIX}) AS tenant
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
      ORDER BY c.relname`
    tenantTables = rows.filter((r) => r.tenant).map((r) => r.table_name)
    platformTables = rows.filter((r) => !r.tenant).map((r) => r.table_name)
  })

  afterAll(async () => {
    await app.close()
  })

  /** Runs `fn` as the runtime role in one transaction, optionally with a centre set — what the api does per request. */
  const asApp = <T>(centreId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> => asAppIn(db, centreId, fn)

  const jihSitePoint = () =>
    inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.centreSite.findUniqueOrThrow({
        where: { centreId: CENTRE_IDS.jih },
        select: { latitude: true, longitude: true, mapDocumentId: true },
      }),
    )
  const jihMapDocumentId = async () => (await jihSitePoint()).mapDocumentId

  it('finds the tenant tables (the checks below are not vacuous)', () => {
    expect(tenantTables).toEqual(
      expect.arrayContaining([
        'centre_site',
        'customer_consent',
        'customer_person',
        'customer_profile',
        'identity_staff_member',
      ]),
    )
    expect(platformTables).toEqual(expect.arrayContaining(['centre', 'identity_user_account']))
  })

  it('forces row level security on the five import tables, and keeps staging out of the exporter (data-migration §4)', async () => {
    const IMPORT_TABLES = [
      'import_batch',
      'import_external_ref',
      'import_source',
      'import_tombstone',
      'imported_payment',
    ]
    const exported = (await tenantTableNames(db)).map((table) => table.name)
    expect(exported.filter((name) => IMPORT_TABLES.includes(name))).toEqual(IMPORT_TABLES)
    expect(exported.filter((name) => name === 'row' || name.includes('staging'))).toEqual([])
    const [staging] = await db.$queryRaw<{ enabled: boolean; forced: boolean }[]>`
      SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'import_staging' AND c.relname = 'row'`
    expect(staging).toEqual({ enabled: true, forced: true })
  })

  it('counts the eleven tables of the payments card among them (payments design §3.2)', () => {
    expect(tenantTables).toEqual(
      expect.arrayContaining([
        'billing_document',
        'billing_number_series',
        'centre_company',
        'ledger_account',
        'ledger_entry',
        'ledger_transaction',
        'payment',
        'payment_gateway_account',
        'payment_gateway_event',
        'payment_part',
        'payment_refund',
      ]),
    )
  })

  it('counts the eleven tables of the passes card among them (passes design §6.2)', () => {
    expect(tenantTables).toEqual(
      expect.arrayContaining([
        'pricing_discount_rule',
        'product',
        'product_code_attempt',
        'product_discount_code',
        'product_discount_code_redemption',
        'product_gift_voucher',
        'product_membership',
        'product_pass',
        'product_pass_allowance',
        'product_pass_item',
        'product_pass_use',
      ]),
    )
  })

  it('every tenant table has ENABLE + FORCE row level security', async () => {
    const rows = await db.$queryRaw<{ table_name: string; rls: boolean; forced: boolean }[]>`
      SELECT c.relname::text AS table_name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY(${tenantTables})
      ORDER BY c.relname`
    expect(rows).toEqual(tenantTables.map((table_name) => ({ table_name, rls: true, forced: true })))
  })

  it('every tenant table has exactly the canonical tenant_isolation policy and no other', async () => {
    // Canonical text: what app_enable_tenant_rls() produced for centre_site, the first tenant table.
    const [canonical] = await db.$queryRaw<{ qual: string; with_check: string }[]>`
      SELECT qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = 'centre_site'`
    expect(canonical?.qual).toContain('app_current_centre_id()')
    const rows = await db.$queryRaw<{ table_name: string; policies: unknown[] }[]>`
      SELECT t.table_name,
        COALESCE((SELECT json_agg(json_build_object('name', p.policyname::text, 'permissive', p.permissive,
                    'roles', p.roles::text[], 'cmd', p.cmd, 'qual', p.qual, 'withCheck', p.with_check))
                  FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.table_name), '[]'::json)
          AS policies
      FROM unnest(${tenantTables}::text[]) AS t(table_name)
      ORDER BY t.table_name`
    expect(rows).toEqual(
      tenantTables.map((table_name) => ({
        table_name,
        policies: [
          {
            name: 'tenant_isolation',
            permissive: 'PERMISSIVE',
            roles: ['public'],
            cmd: 'ALL',
            qual: canonical?.qual,
            withCheck: canonical?.with_check,
          },
        ],
      })),
    )
  })

  it('every tenant table has a unique, non-partial index on exactly (centre_id, id)', async () => {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT DISTINCT c.relname::text AS table_name
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND i.indisunique AND i.indpred IS NULL AND c.relname = ANY(${tenantTables})
        AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
             FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(i.indkey)) = ARRAY['centre_id', 'id']
        AND i.indnkeyatts = 2
      ORDER BY table_name`
    expect(rows.map((r) => r.table_name)).toEqual(tenantTables)
  })

  it('every foreign key between two tenant tables maps centre_id to the referenced centre_id', async () => {
    const rows = await db.$queryRaw<{ constraint_name: string }[]>`
      SELECT con.conname::text AS constraint_name
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class dst ON dst.oid = con.confrelid
      WHERE con.contype = 'f' AND src.relname = ANY(${tenantTables}) AND dst.relname = ANY(${tenantTables})
        AND NOT EXISTS (
          SELECT 1
          FROM unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_att, dst_att, ord)
          JOIN pg_attribute sa ON sa.attrelid = con.conrelid AND sa.attnum = k.src_att
          JOIN pg_attribute da ON da.attrelid = con.confrelid AND da.attnum = k.dst_att
          WHERE sa.attname = 'centre_id' AND da.attname = 'centre_id')`
    expect(rows).toEqual([])
  })

  it('every tenant table has a foreign key (centre_id) -> centre(id)', async () => {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT DISTINCT src.relname::text AS table_name
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class dst ON dst.oid = con.confrelid
      JOIN pg_namespace dn ON dn.oid = dst.relnamespace
      WHERE con.contype = 'f' AND src.relname = ANY(${tenantTables})
        AND dn.nspname = 'public' AND dst.relname = 'centre'
        AND cardinality(con.conkey) = 1
        AND (SELECT attname FROM pg_attribute WHERE attrelid = con.conrelid AND attnum = con.conkey[1]) = 'centre_id'
        AND (SELECT attname FROM pg_attribute WHERE attrelid = con.confrelid AND attnum = con.confkey[1]) = 'id'
      ORDER BY table_name`
    expect(rows.map((r) => r.table_name)).toEqual(tenantTables)
  })

  it('bts_app cannot write platform tables (allowlist excepted)', async () => {
    expect(platformTables).toContain('centre')
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT t.table_name FROM unnest(${platformTables}::text[]) AS t(table_name)
      WHERE has_table_privilege('bts_app', quote_ident(t.table_name), 'INSERT')
         OR has_table_privilege('bts_app', quote_ident(t.table_name), 'UPDATE')
         OR has_table_privilege('bts_app', quote_ident(t.table_name), 'DELETE')
      ORDER BY t.table_name`
    expect(rows.map((r) => r.table_name)).toEqual(PLATFORM_WRITE_ALLOWLIST)
  })

  it('bts_app can read every public table except _prisma_migrations, the platform job tables and import_batch', async () => {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT t.table_name FROM unnest(${[...tenantTables, ...platformTables]}::text[]) AS t(table_name)
      WHERE NOT has_table_privilege('bts_app', quote_ident(t.table_name), 'SELECT')
      ORDER BY t.table_name`
    // Data-migration plan P4: a batch is the tool's record, read through the platform client only.
    expect(rows.map((r) => r.table_name)).toEqual(['import_batch', ...BTS_APP_DENIED])
  })

  /** Design §6 "New invariants": what the catalog-driven snapshot export and restore rely on. */
  describe('snapshot invariants (platform administration)', () => {
    // Widened (T1 review): not only Restrict/No action — CASCADE would delete append-only rows, SET NULL / SET DEFAULT
    // would update them, so no FK at all may lead from an append-only tenant table into a deletable one.
    it('no append-only tenant table has any foreign key into a deletable tenant table', async () => {
      const appendOnly = await db.$queryRaw<{ table_name: string }[]>`
        SELECT t.table_name FROM unnest(${tenantTables}::text[]) AS t(table_name)
        WHERE NOT has_table_privilege('bts_platform', quote_ident(t.table_name), 'DELETE')
        ORDER BY t.table_name`
      expect(appendOnly.map((r) => r.table_name)).toEqual(['audit_log_entry', 'audit_personal_data_access']) // not vacuous
      const rows = await db.$queryRaw<{ constraint_name: string }[]>`
        SELECT con.conname::text AS constraint_name
        FROM pg_constraint con
        JOIN pg_class src ON src.oid = con.conrelid
        JOIN pg_class dst ON dst.oid = con.confrelid
        WHERE con.contype = 'f' AND src.relname = ANY(${tenantTables}) AND dst.relname = ANY(${tenantTables})
          AND NOT has_table_privilege('bts_platform', src.oid, 'DELETE')
          AND has_table_privilege('bts_platform', dst.oid, 'DELETE')
        ORDER BY constraint_name`
      expect(rows).toEqual([])
    })

    it('no foreign key references a sequence-backed tenant primary key (restore re-keys those)', async () => {
      const sequenceKeyed = await db.$queryRaw<{ table_name: string }[]>`
        SELECT DISTINCT c.relname::text AS table_name
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indrelid
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
        LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
        WHERE i.indisprimary AND c.relname = ANY(${tenantTables})
          AND (a.attidentity <> '' OR pg_get_expr(d.adbin, d.adrelid) LIKE 'nextval(%')
        ORDER BY table_name`
      expect(sequenceKeyed.map((r) => r.table_name)).toEqual(
        expect.arrayContaining(['audit_log_entry', 'centre_photo', 'customer_consent']), // not vacuous
      )
      const rows = await db.$queryRaw<{ constraint_name: string }[]>`
        SELECT con.conname::text AS constraint_name
        FROM pg_constraint con
        JOIN pg_class dst ON dst.oid = con.confrelid
        WHERE con.contype = 'f' AND dst.relname = ANY(${sequenceKeyed.map((r) => r.table_name)})
          AND EXISTS (
            SELECT 1 FROM unnest(con.confkey) AS k(att)
            JOIN pg_index i ON i.indrelid = con.confrelid AND i.indisprimary AND k.att = ANY(i.indkey))
        ORDER BY constraint_name`
      expect(rows).toEqual([])
    })

    it('bts_app has no privilege on the snapshot and restore tables; bts_platform reads and writes them', async () => {
      const rows = await db.$queryRaw<{ table_name: string; app: string[]; platform: string[] }[]>`
        SELECT c.relname::text AS table_name,
          ARRAY(SELECT p FROM unnest(${TABLE_PRIVILEGES}::text[]) AS p WHERE has_table_privilege('bts_app', c.oid, p))
            AS app,
          ARRAY(SELECT p FROM unnest(${TABLE_PRIVILEGES}::text[]) AS p
                WHERE has_table_privilege('bts_platform', c.oid, p)) AS platform
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY(${BTS_APP_DENIED})
        ORDER BY table_name`
      expect(rows).toEqual(
        BTS_APP_DENIED.map((table_name) => ({
          table_name,
          app: [],
          platform: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        })),
      )
    })

    it("every tenant table is in the exporter's set (the exporter's own catalog query)", async () => {
      const exported = await tenantTableNames(db)
      expect(exported.map((t) => t.name)).toEqual(tenantTables)
      expect(exported.filter((t) => t.appendOnly).map((t) => t.name)).toEqual([
        'audit_log_entry',
        'audit_personal_data_access',
      ])
    })

    // T1 review: the `platform_` prefix must never be an RLS escape hatch, so a platform table with a centre_id is
    // invisible to bts_app at the table level and at every column.
    it('bts_app has no table- or column-level privilege on any platform_* table with a centre_id', async () => {
      const rows = await db.$queryRaw<{ table_name: string; app: string[] }[]>`
        SELECT c.relname::text AS table_name,
          ARRAY(SELECT p FROM unnest(${TABLE_PRIVILEGES}::text[]) AS p WHERE has_table_privilege('bts_app', c.oid, p))
          || ARRAY(SELECT 'column ' || p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p
                   WHERE has_any_column_privilege('bts_app', c.oid, p)) AS app
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND starts_with(c.relname::text, ${PLATFORM_TABLE_PREFIX})
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'centre_id' AND NOT a.attisdropped)
        ORDER BY table_name`
      expect(rows).toEqual(BTS_APP_DENIED.map((table_name) => ({ table_name, app: [] })))
    })
  })

  it('every public view runs with security_invoker (views must not bypass RLS)', async () => {
    const rows = await db.$queryRaw<{ view_name: string }[]>`
      SELECT c.relname::text AS view_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'v'
        AND NOT COALESCE('security_invoker=true' = ANY(c.reloptions), false)`
    expect(rows).toEqual([])
  })

  it('the tenancy helpers pin search_path, and bts_app can neither enable RLS nor create in public', async () => {
    const functions = await db.$queryRaw<{ name: string; config: string[] | null }[]>`
      SELECT p.proname::text AS name, p.proconfig AS config
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('app_current_centre_id', 'app_enable_tenant_rls')
      ORDER BY p.proname`
    expect(functions).toEqual([
      { name: 'app_current_centre_id', config: ['search_path=pg_catalog, public'] },
      { name: 'app_enable_tenant_rls', config: ['search_path=pg_catalog, public'] },
    ])
    const [privileges] = await db.$queryRaw<{ enableRls: boolean; currentCentre: boolean; createInPublic: boolean }[]>`
      SELECT has_function_privilege('bts_app', 'app_enable_tenant_rls(regclass)', 'EXECUTE') AS "enableRls",
             has_function_privilege('bts_app', 'app_current_centre_id()', 'EXECUTE') AS "currentCentre",
             has_schema_privilege('bts_app', 'public', 'CREATE') AS "createInPublic"`
    expect(privileges).toEqual({ enableRls: false, currentCentre: true, createInPublic: false })
  })

  it('bts_app reads centre but cannot write it', async () => {
    const [privileges] = await db.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
      SELECT has_table_privilege('bts_app', 'centre', 'SELECT') AS sel,
             has_table_privilege('bts_app', 'centre', 'INSERT') AS ins,
             has_table_privilege('bts_app', 'centre', 'UPDATE') AS upd,
             has_table_privilege('bts_app', 'centre', 'DELETE') AS del`
    expect(privileges).toEqual({ sel: true, ins: false, upd: false, del: false })
  })

  it('bts_app cannot write the module flags, column by column (centre modules design §16)', async () => {
    const rows = await db.$queryRaw<{ column_name: string; upd: boolean; ins: boolean }[]>`
      SELECT column_name,
             has_column_privilege('bts_app', 'centre', column_name, 'UPDATE') AS upd,
             has_column_privilege('bts_app', 'centre', column_name, 'INSERT') AS ins
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'centre' AND column_name LIKE 'module\\_%'
      ORDER BY column_name`
    expect(rows).toEqual(
      [
        'module_benefit_cards',
        'module_check_in',
        'module_credit',
        'module_online_payments',
        'module_passes',
        'module_reservations',
        'module_student_status',
        'module_vouchers',
      ].map((column_name) => ({ column_name, upd: false, ins: false })),
    )
    await expect(
      asAppIn(db, null, (tx) => tx.$executeRaw`UPDATE centre SET module_credit = false WHERE slug = 'jih'`),
    ).rejects.toThrow(/permission denied/)
  })

  describe('identity and customer tables', () => {
    const SUBJECT = 'invariants-subject-1'

    it('bts_app reads identity_user_account but cannot write it', async () => {
      const [privileges] = await db.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
        SELECT has_table_privilege('bts_app', 'identity_user_account', 'SELECT') AS sel,
               has_table_privilege('bts_app', 'identity_user_account', 'INSERT') AS ins,
               has_table_privilege('bts_app', 'identity_user_account', 'UPDATE') AS upd,
               has_table_privilege('bts_app', 'identity_user_account', 'DELETE') AS del`
      expect(privileges).toEqual({ sel: true, ins: false, upd: false, del: false })
    })

    it('bts_app may only read and append customer_consent (append-only log)', async () => {
      const [privileges] = await db.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
        SELECT has_table_privilege('bts_app', 'customer_consent', 'SELECT') AS sel,
               has_table_privilege('bts_app', 'customer_consent', 'INSERT') AS ins,
               has_table_privilege('bts_app', 'customer_consent', 'UPDATE') AS upd,
               has_table_privilege('bts_app', 'customer_consent', 'DELETE') AS del`
      expect(privileges).toEqual({ sel: true, ins: true, upd: false, del: false })
    })

    it('app_sync_user_account is SECURITY DEFINER with a pinned search_path, executable only by the app roles', async () => {
      const functions = await db.$queryRaw<
        { definer: boolean; config: string[] | null; args: string; result: string }[]
      >`
        SELECT p.prosecdef AS definer, p.proconfig AS config,
               pg_get_function_identity_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS result
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'app_sync_user_account'`
      expect(functions).toEqual([
        {
          definer: true,
          config: ['search_path=pg_catalog, public, pg_temp', 'TimeZone=UTC'],
          args: 'subject text, email text, first text, last text',
          result: 'uuid',
        },
      ])
      const grantees = await db.$queryRaw<{ grantee: string }[]>`
        SELECT COALESCE(r.rolname::text, 'PUBLIC') AS grantee
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN LATERAL aclexplode(p.proacl) a
        LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE n.nspname = 'public' AND p.proname = 'app_sync_user_account'
          AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner
        ORDER BY grantee`
      expect(grantees.map((g) => g.grantee)).toEqual(['bts_app', 'bts_platform'])
    })

    it('app_sync_user_account is owned by bts_identity_writer, which may only read, upsert and delete accounts', async () => {
      const owners = await db.$queryRaw<{ owner: string; superuser: boolean; bypassRls: boolean; login: boolean }[]>`
        SELECT r.rolname::text AS owner, r.rolsuper AS superuser, r.rolbypassrls AS "bypassRls", r.rolcanlogin AS login
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner
        WHERE n.nspname = 'public' AND p.proname = 'app_sync_user_account'`
      expect(owners).toEqual([{ owner: 'bts_identity_writer', superuser: false, bypassRls: false, login: false }])
      const [schema] = await db.$queryRaw<{ create: boolean }[]>`
        SELECT has_schema_privilege('bts_identity_writer', 'public', 'CREATE') AS "create"`
      expect(schema).toEqual({ create: false }) // granted only for the ownership change, then revoked
      const grants = await db.$queryRaw<{ table_name: string; privilege: string }[]>`
        SELECT t.table_name, p.privilege
        FROM unnest(${[...tenantTables, ...platformTables]}::text[]) AS t(table_name)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(privilege)
        WHERE has_table_privilege('bts_identity_writer', quote_ident(t.table_name), p.privilege)
        ORDER BY t.table_name, p.privilege`
      expect(grants).toEqual([
        { table_name: 'identity_user_account', privilege: 'DELETE' }, // app_account_erasure's remove (GDPR-4)
        { table_name: 'identity_user_account', privilege: 'INSERT' },
        { table_name: 'identity_user_account', privilege: 'SELECT' },
        { table_name: 'identity_user_account', privilege: 'UPDATE' },
      ])
    })

    it('bts_app upserts an account through app_sync_user_account, never directly', async () => {
      const sync = (email: string, first: string | null, last: string | null) =>
        asApp(
          null,
          (tx) => tx.$queryRaw<{ id: string }[]>`
            SELECT app_sync_user_account(${SUBJECT}, ${email}, ${first}, ${last})::text AS id`,
        )
      const first = await sync(' Sync@Example.com ', 'Jan', 'Novák')
      const second = await sync('sync2@example.com', 'Jana', null)
      expect(second).toEqual(first)
      const rows = await db.$queryRaw<{ email: string; first_name: string; last_name: string | null }[]>`
        SELECT email, first_name, last_name FROM identity_user_account WHERE keycloak_subject = ${SUBJECT}`
      expect(rows).toEqual([{ email: 'sync2@example.com', first_name: 'Jana', last_name: null }])
      await expect(
        asApp(
          null,
          (tx) => tx.$executeRaw`
            INSERT INTO identity_user_account (id, keycloak_subject, email, updated_at)
            VALUES (gen_random_uuid(), 'direct-insert', 'direct@example.com', now())`,
        ),
      ).rejects.toThrow(/permission denied/)
    })

    it('app_sync_user_account writes nothing for an unchanged identity, and updates a changed one', async () => {
      const sync = (last: string) =>
        asApp(
          null,
          (tx) => tx.$queryRaw<{ id: string }[]>`
          SELECT app_sync_user_account('invariants-no-op', 'no-op@example.com', 'Jan', ${last})::text AS id`,
        )
      const updatedAt = async () => {
        const [row] = await db.$queryRaw<{ updatedAt: Date; xmin: string }[]>`
          SELECT updated_at AS "updatedAt", xmin::text AS xmin FROM identity_user_account
          WHERE keycloak_subject = 'invariants-no-op'`
        return row
      }
      const created = await sync('Novák')
      const before = await updatedAt()
      expect(await sync('Novák')).toEqual(created) // same id from the fallback SELECT
      expect(await updatedAt()).toEqual(before) // same updated_at and same row version: no write at all
      expect(await sync('Nováček')).toEqual(created)
      expect((await updatedAt())?.xmin).not.toBe(before?.xmin)
    })

    it('app_sync_user_account normalises the e-mail and rejects one held by another subject', async () => {
      const rows = await asApp(null, async (tx) => {
        const [synced] = await tx.$queryRaw<{ id: string }[]>`
          SELECT app_sync_user_account('invariants-subject-3', ' Third@Example.COM ', NULL, NULL)::text AS id`
        return tx.$queryRaw<{ email: string }[]>`
          SELECT email FROM identity_user_account WHERE id = ${synced?.id}::uuid`
      })
      expect(rows).toEqual([{ email: 'third@example.com' }])
      await expect(
        asApp(
          null,
          (tx) => tx.$queryRaw`SELECT app_sync_user_account('invariants-subject-2', 'SYNC2@example.com', NULL, NULL)`,
        ),
      ).rejects.toThrow(/identity_user_account_email_key/)
    })

    it('identity_user_account.email must be lower-cased and trimmed (CHECK)', async () => {
      await expect(
        db.$executeRaw`
          INSERT INTO identity_user_account (id, keycloak_subject, email, updated_at)
          VALUES (gen_random_uuid(), 'mixed-case', 'Mixed@Example.com', now())`,
      ).rejects.toThrow(/identity_user_account_email_lower/)
    })

    it.each(['', '@example.com', 'no-at-sign'])(
      'identity_user_account.email must look like an address, not %p (CHECK)',
      async (email) => {
        await expect(
          asApp(null, (tx) => tx.$queryRaw`SELECT app_sync_user_account('invalid-email', ${email}, NULL, NULL)`),
        ).rejects.toThrow(/identity_user_account_email_shape/)
      },
    )

    describe('customer_profile and customer_person under bts_app at jih', () => {
      const PROFILE_ID = 'b0000000-0000-4000-8000-0000000000aa'

      const insertProfile = (tx: Tx, email: string | null, phone: string | null) => tx.$executeRaw`
        INSERT INTO customer_profile (id, centre_id, email_normalized, phone_e164, language, updated_at)
        VALUES (gen_random_uuid(), ${CENTRE_IDS.jih}::uuid, ${email}, ${phone}, 'cs', now())`

      it('numbers a new profile from customer_number_seq (100001 and up)', async () => {
        const rows = await asApp(CENTRE_IDS.jih, async (tx) => {
          await tx.$executeRaw`
            INSERT INTO customer_profile (id, centre_id, language, updated_at)
            VALUES (${PROFILE_ID}::uuid, ${CENTRE_IDS.jih}::uuid, 'cs', now())`
          return tx.$queryRaw<{ customer_number: string }[]>`
            SELECT customer_number FROM customer_profile WHERE id = ${PROFILE_ID}::uuid`
        })
        expect(rows).toEqual([{ customer_number: expect.stringMatching(/^1\d{5,}$/) }])
        expect(Number(rows[0]?.customer_number)).toBeGreaterThanOrEqual(100001)
      })

      it('rejects an e-mail that is not normalised (CHECK)', async () => {
        await expect(asApp(CENTRE_IDS.jih, (tx) => insertProfile(tx, 'Klara@Example.com', null))).rejects.toThrow(
          /customer_profile_email_normalized_lower/,
        )
      })

      it('rejects an empty e-mail instead of NULL (CHECK)', async () => {
        await expect(asApp(CENTRE_IDS.jih, (tx) => insertProfile(tx, '', null))).rejects.toThrow(
          /customer_profile_email_normalized_not_empty/,
        )
      })

      it('rejects a phone that is not E.164 (CHECK)', async () => {
        await expect(asApp(CENTRE_IDS.jih, (tx) => insertProfile(tx, null, '604 123 456'))).rejects.toThrow(
          /customer_profile_phone_e164_format/,
        )
      })

      it('allows exactly one self person per profile (partial unique)', async () => {
        const insertSelf = (tx: Tx) => tx.$executeRaw`
          INSERT INTO customer_person (id, centre_id, customer_profile_id, first_name, last_name, updated_at)
          VALUES (gen_random_uuid(), ${CENTRE_IDS.jih}::uuid, ${PROFILE_ID}::uuid, 'Jan', 'Novák', now())`
        await asApp(CENTRE_IDS.jih, insertSelf)
        await expect(asApp(CENTRE_IDS.jih, insertSelf)).rejects.toThrow(/customer_person_one_self/)
      })

      it('appends a consent but denies updating or deleting one', async () => {
        await asApp(
          CENTRE_IDS.jih,
          (tx) => tx.$executeRaw`
            INSERT INTO customer_consent (centre_id, customer_profile_id, kind, granted, source, given_at, updated_at)
            VALUES (${CENTRE_IDS.jih}::uuid, ${PROFILE_ID}::uuid, 'terms', true, 'sign_up', now(), now())`,
        )
        await expect(
          asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`UPDATE customer_consent SET granted = false`),
        ).rejects.toThrow(/permission denied/)
        await expect(asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`DELETE FROM customer_consent`)).rejects.toThrow(
          /permission denied/,
        )
      })
    })
  })

  it('btree_gist is installed (ARC-5)', async () => {
    const rows = await db.$queryRaw<
      { extname: string }[]
    >`SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`
    expect(rows).toEqual([{ extname: 'btree_gist' }])
  })

  describe('row level security under bts_app', () => {
    it('returns no rows when no centre is set', async () => {
      const rows = await asApp(null, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM centre_site`)
      expect(rows).toEqual([])
    })

    it.each(['identity_staff_member', 'customer_profile', 'customer_person', 'customer_consent'])(
      'returns no %s rows when no centre is set, and only the set centre rows otherwise',
      async (table) => {
        const count = (centreId: string | null) =>
          asApp(centreId, async (tx) => {
            const [row] = await tx.$queryRawUnsafe<{ total: number; foreign: number }[]>(
              `SELECT count(*)::int AS total, count(*) FILTER (WHERE centre_id <> $1::uuid)::int AS foreign FROM ${table}`,
              CENTRE_IDS.jih,
            )
            return row
          })
        const [owner] = await db.$queryRawUnsafe<{ total: number }[]>(`SELECT count(*)::int AS total FROM ${table}`)
        expect(owner?.total).toBeGreaterThan(0) // seeded, so the zero below is not vacuous
        expect(await count(null)).toEqual({ total: 0, foreign: 0 })
        expect(await count(CENTRE_IDS.jih)).toEqual({ total: expect.any(Number), foreign: 0 })
      },
    )

    it('returns exactly the set centre row', async () => {
      const rows = await asApp(
        CENTRE_IDS.jih,
        (tx) => tx.$queryRaw<{ centre_id: string }[]>`SELECT centre_id::text FROM centre_site`,
      )
      expect(rows).toEqual([{ centre_id: CENTRE_IDS.jih }])
    })

    it('runs as bts_app inside the transaction', async () => {
      const rows = await asApp(
        CENTRE_IDS.jih,
        (tx) => tx.$queryRaw<{ who: string }[]>`SELECT current_user::text AS who`,
      )
      expect(rows).toEqual([{ who: 'bts_app' }])
    })

    it('rejects an insert of another centre row (WITH CHECK)', async () => {
      await expect(
        asApp(
          CENTRE_IDS.jih,
          (tx) => tx.$executeRaw`
            INSERT INTO centre_site (id, centre_id, accent_color, secondary_color, updated_at)
            VALUES (${SEVER_SITE_ID}::uuid, ${CENTRE_IDS.sever}::uuid, '#1D4ED8', '#0E141A', now())`,
        ),
      ).rejects.toThrow(RLS_VIOLATION)
    })

    it('rejects moving the own row to another centre (WITH CHECK)', async () => {
      await expect(
        asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`UPDATE centre_site SET centre_id = ${CENTRE_IDS.sever}::uuid`),
      ).rejects.toThrow(RLS_VIOLATION)
    })

    it('denies writing centre', async () => {
      await expect(asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`UPDATE centre SET name = 'x'`)).rejects.toThrow(
        /permission denied/,
      )
    })
  })

  it('rejects a brand colour that is not #RRGGBB (XC-19)', async () => {
    const centre = await db.centre.create({
      data: { slug: 'colour-check', name: 'Colour check', currency: 'CZK', defaultLanguage: 'cs' },
    })
    await expect(
      db.$executeRaw`
        INSERT INTO centre_site (id, centre_id, accent_color, secondary_color, updated_at)
        VALUES (gen_random_uuid(), ${centre.id}::uuid, 'red', '#0E141A', now())`,
    ).rejects.toThrow(/centre_site_colours_hex/)
  })

  it.each([
    ['suspended', null],
    ['active', new Date('2026-10-01T08:00:00.000Z')],
  ])('rejects status %p with suspended_at %p (CHECK centre_suspension_consistent, PLT-2)', async (status, at) => {
    await expect(
      db.$executeRaw`UPDATE centre SET status = ${status}::centre_status, suspended_at = ${at} WHERE slug = 'jih'`,
    ).rejects.toThrow(/centre_suspension_consistent/)
  })

  it('the seed keeps zapad suspended since 2026-10-01', async () => {
    const rows = await db.$queryRaw<{ slug: string; status: string; suspendedAt: Date | null }[]>`
      SELECT slug, status::text AS status, suspended_at AS "suspendedAt" FROM centre ORDER BY slug`
    expect(rows.filter((r) => r.status === 'suspended')).toEqual([
      { slug: 'zapad', status: 'suspended', suspendedAt: new Date('2026-10-01T08:00:00.000Z') },
    ])
    expect(rows.filter((r) => r.status === 'active').every((r) => r.suspendedAt === null)).toBe(true)
  })

  it.each(['production', 'stage', ''])('the seed refuses ENV=%p', async (env) => {
    const original = process.env.ENV
    process.env.ENV = env
    try {
      await expect(seedCentres(db)).rejects.toThrow(
        `The demo seed runs only with ENV in development, test, local; got '${env}'.`,
      )
    } finally {
      process.env.ENV = original
    }
  })

  it('seeding twice leaves the same rows', async () => {
    const subjects = Object.values(TEST_IDENTITIES).map((i) => i.subject)
    /** Every seeded identity row except updated_at, which a re-run bumps. */
    const snapshot = () => db.$queryRaw<{ rows: unknown }[]>`
      SELECT json_build_object(
        'centres', (SELECT json_agg(to_jsonb(c) - 'updated_at' ORDER BY c.id)
                    FROM centre c WHERE c.id = ANY(${Object.values(CENTRE_IDS)}::uuid[])),
        'accounts', (SELECT json_agg(to_jsonb(a) - 'updated_at' ORDER BY a.keycloak_subject)
                     FROM identity_user_account a WHERE a.keycloak_subject = ANY(${subjects})),
        'staff', (SELECT json_agg(to_jsonb(s) - 'updated_at' ORDER BY s.id) FROM identity_staff_member s),
        'profiles', (SELECT json_agg(to_jsonb(p) - 'updated_at' ORDER BY p.id) FROM customer_profile p),
        'people', (SELECT json_agg(to_jsonb(p) - 'updated_at' ORDER BY p.id) FROM customer_person p),
        'consents', (SELECT json_agg(to_jsonb(c) - 'updated_at' ORDER BY c.id) FROM customer_consent c),
        'sites', (SELECT json_agg(to_jsonb(s) - 'updated_at' ORDER BY s.id) FROM centre_site s),
        'documents', (SELECT json_agg(to_jsonb(d) - 'updated_at' ORDER BY d.id) FROM document d),
        'photos', (SELECT json_agg(to_jsonb(p) - 'updated_at' ORDER BY p.id) FROM centre_photo p)
      ) AS rows`
    // With the api's map renderer, as `npm run seed` runs it: the first run renders jih's missing map, the second keeps it.
    await seedSite(db, app.get(MapTilesService))
    const before = await snapshot()
    const jihMapId = await jihMapDocumentId()
    expect(jihMapId).toEqual(expect.any(String))
    mapTilesFake.reset()
    await seedCentres(db)
    await seedIdentities(db)
    await seedSite(db, app.get(MapTilesService))
    expect(await snapshot()).toEqual(before)
    expect(await jihMapDocumentId()).toBe(jihMapId)
    expect(mapTilesFake.requests).toEqual([])
    const [counts] = await db.$queryRaw<Record<string, number>[]>`
      SELECT (SELECT count(*)::int FROM centre WHERE id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS centres,
             (SELECT count(*)::int FROM centre_site WHERE centre_id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS sites,
             (SELECT count(*)::int FROM identity_user_account WHERE keycloak_subject = ANY(${subjects})) AS accounts,
             (SELECT count(*)::int FROM identity_staff_member s JOIN identity_user_account a ON a.id = s.user_account_id
              WHERE a.keycloak_subject = ANY(${subjects})) AS staff,
             (SELECT count(*)::int FROM customer_profile WHERE id::text LIKE 'c2000000-%') AS profiles,
             (SELECT count(*)::int FROM customer_person WHERE customer_profile_id::text LIKE 'c2000000-%') AS people,
             (SELECT count(*)::int FROM customer_consent WHERE customer_profile_id::text LIKE 'c2000000-%') AS consents,
             (SELECT count(*)::int FROM document WHERE id::text LIKE 'd0c00000-%') AS documents,
             (SELECT count(*)::int FROM centre_photo) AS photos`
    expect(counts).toEqual({
      centres: 6,
      sites: 6,
      accounts: Object.keys(TEST_IDENTITIES).length,
      staff: 6,
      profiles: identityProfiles.length,
      people: identityProfiles.length,
      consents: identityProfiles.filter((p) => p.username).length * SIGN_UP_CONSENT_KINDS,
      documents: 4,
      photos: 3,
    })
  })

  it('the seed renders a moved map again, deletes the replaced one, and saves no map when the tile server is down', async () => {
    const maps = app.get(MapTilesService)
    await seedSite(db, maps)
    const keptId = await jihMapDocumentId()
    // The stored point differs from the seed's: the seed moves it back and renders that point's map.
    await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.centreSite.update({ where: { centreId: CENTRE_IDS.jih }, data: { latitude: 49.1951 } }),
    )
    mapTilesFake.reset()
    await seedSite(db, maps)
    const renderedId = await jihMapDocumentId()
    expect(renderedId).toEqual(expect.any(String))
    expect(renderedId).not.toBe(keptId)
    expect(mapTilesFake.requests).toHaveLength(6)
    expect(await inCentre(db, CENTRE_IDS.jih, (tx) => tx.document.count({ where: { id: keptId ?? '' } }))).toBe(0)

    await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.centreSite.update({ where: { centreId: CENTRE_IDS.jih }, data: { latitude: 49.1951 } }),
    )
    mapTilesFake.reset()
    mapTilesFake.down = true
    const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true)
    let written: unknown[]
    try {
      await seedSite(db, maps)
    } finally {
      written = stderr.mock.calls.map(([chunk]) => chunk)
      stderr.mockRestore()
      mapTilesFake.reset()
    }
    expect(written).toEqual([
      `Seed: the map of centre ${CENTRE_IDS.jih} could not be rendered (Request failed with status code 500).\n`,
    ])
    expect(await jihSitePoint()).toEqual({ latitude: 49.1659, longitude: 16.6036, mapDocumentId: null })
    expect(await inCentre(db, CENTRE_IDS.jih, (tx) => tx.document.count({ where: { kind: 'centre_map' } }))).toBe(0)
  })

  it('the seed links each test identity by its fixed Keycloak subject and unlinks the claim fixture again', async () => {
    const claimer = TEST_IDENTITIES['test-claimer']
    const [account] = await db.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM identity_user_account WHERE keycloak_subject = ${claimer.subject}`
    await db.$executeRaw`
      UPDATE customer_profile SET user_account_id = ${account?.id}::uuid WHERE email_normalized = ${claimer.email}`
    await seedIdentities(db)
    const rows = await db.$queryRaw<{ id: string; subject: string | null }[]>`
      SELECT p.id::text, a.keycloak_subject AS subject FROM customer_profile p
      LEFT JOIN identity_user_account a ON a.id = p.user_account_id
      WHERE p.id::text LIKE 'c2000000-%' ORDER BY p.id`
    expect(rows).toEqual(
      identityProfiles
        .map(({ id, username }) => ({ id, subject: username ? TEST_IDENTITIES[username].subject : null }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    )
    const staff = await db.$queryRaw<{ subject: string; role: string; refund: boolean; active: boolean }[]>`
      SELECT a.keycloak_subject AS subject, s.role::text AS role, s.can_refund AS refund,
             s.activated_at IS NOT NULL AS active
      FROM identity_staff_member s JOIN identity_user_account a ON a.id = s.user_account_id
      WHERE s.centre_id = ${CENTRE_IDS.jih}::uuid ORDER BY a.keycloak_subject`
    expect(staff).toEqual([
      { subject: TEST_IDENTITIES['test-reception'].subject, role: 'reception', refund: false, active: true },
      { subject: TEST_IDENTITIES['test-reception-refund'].subject, role: 'reception', refund: true, active: true },
      { subject: TEST_IDENTITIES['test-centre-admin'].subject, role: 'centre_admin', refund: false, active: true },
      { subject: TEST_IDENTITIES['test-invited-reception'].subject, role: 'reception', refund: false, active: false },
    ])
  })
})
