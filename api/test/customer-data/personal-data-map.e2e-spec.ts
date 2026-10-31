import { INestApplication } from '@nestjs/common'

import { PERSONAL_DATA_MAP } from '../../src/customer-data/personal-data-map'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'

/** The tables a person's data starts from: a foreign key to one of them means the table names a person. */
const PERSON_TABLES = ['customer_profile', 'customer_person', 'identity_user_account']

/**
 * Customer-data design §2.1: `PERSONAL_DATA_MAP` is the catalog of a person's data. A tenant table with a foreign key to
 * a person, or a `*_profile_id` column, that is not listed fails here, so a later card cannot forget its table.
 */
describe('PERSONAL_DATA_MAP', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const mapped = () => PERSONAL_DATA_MAP.map((entry) => entry.table)

  it('lists every tenant table with a foreign key to a person or a *_profile_id column', async () => {
    const rows = await db.$queryRaw<{ table: string }[]>`
      SELECT r.relname::text AS table
      FROM pg_class r
      JOIN pg_namespace n ON n.oid = r.relnamespace
      WHERE n.nspname = 'public' AND r.relkind = 'r' AND r.relrowsecurity AND (
        EXISTS (
          SELECT 1 FROM pg_constraint c
          WHERE c.contype = 'f' AND c.conrelid = r.oid AND c.confrelid::regclass::text = ANY (${PERSON_TABLES})
        )
        OR EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attname LIKE '%\_profile\_id'
        )
      )`
    expect(rows.length).toBeGreaterThan(10)
    expect(rows.map((row) => row.table).filter((table) => !mapped().includes(table))).toEqual([])
  })

  it('names only tables that exist, once each', async () => {
    const rows = await db.$queryRaw<{ table: string }[]>`
      SELECT table_name::text AS table FROM information_schema.tables WHERE table_schema = 'public'`
    const tables = rows.map((row) => row.table)
    expect(mapped().filter((table) => !tables.includes(table))).toEqual([])
    expect(new Set(mapped()).size).toBe(mapped().length)
  })
})
