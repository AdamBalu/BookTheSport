import { INestApplicationContext } from '@nestjs/common'
import { Client } from 'pg'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb } from '../../src/import/db/import-db.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun, withDatabase } from '../pg-db'
import { inCentre } from '../utils/centre.utils'
import { commitHarness, freshCentre, loadableFixture, writesOf } from '../utils/import-commit.utils'

/**
 * Data migration plan P3, P4, P9, review focus 15, on real logins: every table a step writes is written under `bts_import`
 * with its real rights, which PGlite's superuser can't prove, and the session lock meets a real `claim`. Runs only under
 * `npm run test:e2e:pg`.
 */
describe('Import commit on real logins', () => {
  const run = readPgSmokeRun()
  if (!run) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres))
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('commits the whole fixture under bts_import, and a second run writes nothing', async () => {
    const centre = await freshCentre(db)

    const first = await harness.commitFolder(centre, harness.remember(loadableFixture()))
    const second = await harness.commitFolder(centre, harness.remember(loadableFixture()))

    expect(writesOf(first.result)).toBeGreaterThan(0)
    expect(writesOf(second.result)).toBe(0)
    await inCentre(db, centre.id, async (tx) => {
      expect(await tx.customerProfile.count({ where: { centreId: centre.id } })).toBeGreaterThan(300)
      expect(await tx.priceList.count({ where: { centreId: centre.id } })).toBe(3)
      const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: second.batchId } })
      expect(batch.status).toBe('committed')
    })
  }, 300_000)

  // G1: the type in the unique key is a filter under RLS, so without this index a lookup read all of a source's refs.
  it('a ref looked up by its source id reaches an index on that id under bts_import', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(centre, harness.folder({ customers: 'id,last_name\nK,Modelová\n' }))
    const { sourceId } = await inCentre(db, centre.id, (tx) =>
      tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }),
    )
    const plan = await harness.inCls(() =>
      context.get(ImportDb).step(centre.id, async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off')
        const rows = await tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
          `EXPLAIN SELECT x.entity_id FROM import_external_ref x
           WHERE x.source_id = $1::uuid AND x.entity_type = 'customer_profile'::import_entity_type AND x.external_id = 'K'`,
          sourceId,
        )
        return rows.map((row) => row['QUERY PLAN']).join('\n')
      }),
    )
    expect(plan).toMatch(/Index Cond: \(\(source_id = .*\) AND \(external_id = 'K'::text\)\)/)
  }, 120_000)

  it('another data job of the centre refuses while its session lock is held: the snapshot comes first', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(
      centre,
      harness.folder({ customers: 'id,last_name\nK,Modelová\n' }),
    )
    const [{ name } = { name: '' }] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`
    const holder = new Client({ connectionString: withDatabase(run.ownerUrl, name) })
    await holder.connect()
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [`centre-data:${centre.id}`])
      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'DATA_JOB_RUNNING' })
    } finally {
      await holder.end()
    }
    const written = await inCentre(db, centre.id, (tx) => tx.customerProfile.count({ where: { centreId: centre.id } }))
    expect(written).toBe(0)
    // The holder's gone with its session, and the same commit now runs: taking the snapshot, then its own lock.
    const result = await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
    expect(result.steps).toEqual([{ file: 'customers', inserted: 2, updated: 0, refs: 1 }])
  }, 120_000)
})
