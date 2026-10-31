import { INestApplication } from '@nestjs/common'

import { IMPORT_COVERAGE } from '../../src/import/coverage'
import { FORMAT_FILES } from '../../src/import/format/format'
import { tenantTableNames } from '../../src/platform/snapshots/catalog'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'

/**
 * Data-migration design §14: every table has an import decision, read from the catalog rather than a list, so a later
 * card cannot add a table without deciding. A row with `until` fails once its table exists, so the card creating it must
 * confirm the decision and remove `until`.
 */
describe('IMPORT_COVERAGE', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let existing: string[]

  const listed = () => IMPORT_COVERAGE.map((row) => row.table)

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    const rows = await db.$queryRaw<{ table: string }[]>`
      SELECT c.relname::text AS table
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`
    existing = rows.map((row) => row.table)
  })

  afterAll(async () => {
    await app.close()
  })

  it('every table of the public schema has a row', () => {
    expect(existing.length).toBeGreaterThan(50)
    expect(existing).toEqual(expect.arrayContaining(['centre', 'identity_user_account']))
    expect(existing.filter((table) => !listed().includes(table))).toEqual([])
  })

  it('every forced-RLS table has a row', async () => {
    const tenant = await tenantTableNames(db)
    expect(tenant.length).toBeGreaterThan(50)
    expect(tenant.map((table) => table.name).filter((table) => !listed().includes(table))).toEqual([])
  })

  it('a row with no until names an existing table', () => {
    const current = IMPORT_COVERAGE.filter((row) => row.until === null).map((row) => row.table)
    expect(current.filter((table) => !existing.includes(table))).toEqual([])
  })

  it('a row with until names a table that does not exist yet', () => {
    const pending = IMPORT_COVERAGE.filter((row) => row.until !== null).map((row) => row.table)
    expect(pending.filter((table) => existing.includes(table))).toEqual([])
  })

  it('importable has a file, excluded and derived have a reason', () => {
    const wrong = IMPORT_COVERAGE.filter((row) =>
      row.treatment === 'importable' ? !row.file || row.reason !== null : !row.reason || row.file !== null,
    ).map((row) => row.table)
    expect(wrong).toEqual([])
  })

  it('every importable row names a format file, and every format file has a row', () => {
    const named = IMPORT_COVERAGE.flatMap((row) => [...(row.file ? [row.file] : []), ...row.alsoFiles])
    const declared = FORMAT_FILES.map((file) => file.file)
    expect(named.filter((file) => !declared.includes(file))).toEqual([])
    expect(declared.filter((file) => !named.includes(file))).toEqual([])
  })

  it('no table appears twice', () => {
    expect(listed().filter((table, index) => listed().indexOf(table) !== index)).toEqual([])
  })
})
