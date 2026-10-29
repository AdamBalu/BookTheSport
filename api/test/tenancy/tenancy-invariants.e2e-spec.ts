import { INestApplication } from '@nestjs/common'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

const SEVER_SITE_ID = 'a1b2c3d4-0000-4000-8000-000000000999'
const RLS_VIOLATION = /row-level security policy/
/** Platform tables bts_app may write. Each entry carries its reason. */
const PLATFORM_WRITE_ALLOWLIST = [
  'demo_item', // agent-stack sample module, written by the demo routes until accounts-sign-in removes it (ADR-0001)
]

/**
 * ADR-0004 / ADR-0010, enforced from the catalog: every future tenant table is covered without editing this spec.
 * A tenant table is any public table (relkind r/p) with a `centre_id` column; every other public table except
 * `_prisma_migrations` is a platform table.
 */
describe('Tenancy invariants', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let tenantTables: string[]
  let platformTables: string[]

  beforeAll(async () => {
    app = await createTestApp()
    db = app.get(PRISMA_CLIENT)
    await seedCentres(db)
    const rows = await db.$queryRaw<{ table_name: string; tenant: boolean }[]>`
      SELECT c.relname::text AS table_name,
        EXISTS (SELECT 1 FROM pg_attribute a
                WHERE a.attrelid = c.oid AND a.attname = 'centre_id' AND NOT a.attisdropped) AS tenant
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
  const asApp = <T>(centreId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_app`
      if (centreId) await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return fn(tx)
    })

  it('finds the tenant tables (the checks below are not vacuous)', () => {
    expect(tenantTables).toContain('centre_site')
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

  it('bts_app can read every public table except _prisma_migrations', async () => {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT t.table_name FROM unnest(${[...tenantTables, ...platformTables]}::text[]) AS t(table_name)
      WHERE NOT has_table_privilege('bts_app', quote_ident(t.table_name), 'SELECT')`
    expect(rows).toEqual([])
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
    await seedCentres(db)
    const [counts] = await db.$queryRaw<{ centres: number; sites: number }[]>`
      SELECT (SELECT count(*)::int FROM centre WHERE id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS centres,
             (SELECT count(*)::int FROM centre_site WHERE centre_id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS sites`
    expect(counts).toEqual({ centres: 3, sites: 3 })
  })
})
