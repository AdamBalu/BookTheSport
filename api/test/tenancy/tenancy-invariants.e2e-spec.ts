import { INestApplication } from '@nestjs/common'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

const SEVER_SITE_ID = 'a1b2c3d4-0000-4000-8000-000000000999'
const RLS_VIOLATION = /row-level security policy/

/**
 * ADR-0004 / ADR-0010, enforced from the catalog: every future tenant table is covered without editing this spec.
 * A tenant table is any public table with a `centre_id` column.
 */
describe('Tenancy invariants', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let tenantTables: string[]

  beforeAll(async () => {
    app = await createTestApp()
    db = app.get(PRISMA_CLIENT)
    await seedCentres(db)
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'centre_id'
      ORDER BY table_name`
    tenantTables = rows.map((r) => r.table_name)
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

  it('every tenant table has ENABLE + FORCE row level security and the tenant_isolation policy', async () => {
    const rows = await db.$queryRaw<{ table_name: string; rls: boolean; forced: boolean; policy: boolean }[]>`
      SELECT c.relname AS table_name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
        EXISTS (SELECT 1 FROM pg_policies p
                WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'tenant_isolation') AS policy
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY(${tenantTables})
      ORDER BY c.relname`
    expect(rows).toEqual(tenantTables.map((table_name) => ({ table_name, rls: true, forced: true, policy: true })))
  })

  it('every tenant table has a unique index on (centre_id, id)', async () => {
    const rows = await db.$queryRaw<{ table_name: string }[]>`
      SELECT DISTINCT c.relname AS table_name
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND i.indisunique AND c.relname = ANY(${tenantTables})
        AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
             FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(i.indkey)) = ARRAY['centre_id', 'id']
        AND i.indnkeyatts = 2
      ORDER BY table_name`
    expect(rows.map((r) => r.table_name)).toEqual(tenantTables)
  })

  it('every foreign key between two tenant tables includes centre_id in its key', async () => {
    const rows = await db.$queryRaw<{ constraint_name: string }[]>`
      SELECT con.conname AS constraint_name
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class dst ON dst.oid = con.confrelid
      WHERE con.contype = 'f' AND src.relname = ANY(${tenantTables}) AND dst.relname = ANY(${tenantTables})
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                        WHERE a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey) AND a.attname = 'centre_id')`
    expect(rows).toEqual([])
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

  it('seeding twice leaves the same rows', async () => {
    await seedCentres(db)
    const [counts] = await db.$queryRaw<{ centres: number; sites: number }[]>`
      SELECT (SELECT count(*)::int FROM centre WHERE id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS centres,
             (SELECT count(*)::int FROM centre_site WHERE centre_id = ANY(${Object.values(CENTRE_IDS)}::uuid[])) AS sites`
    expect(counts).toEqual({ centres: 3, sites: 3 })
  })
})
