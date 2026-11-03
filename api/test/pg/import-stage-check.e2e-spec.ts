import { INestApplicationContext } from '@nestjs/common'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb } from '../../src/import/db/import-db.service'
import { BatchCounts } from '../../src/import/stage/batch-counts'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { inCentre } from '../utils/centre.utils'
import { changeManifest, fixtureCopy, importHarness, removeFolder } from '../utils/import.utils'
import { createSupportGrant } from '../utils/support.utils'

const { jih, sever } = CENTRE_IDS

/**
 * Data migration plan P3, P4, on real logins: `stage` writes on the `bts_platform` login and `check` works under
 * `bts_import`, whose rights PGlite's superuser can't prove. Runs only under `npm run test:e2e:pg`.
 */
describe('Import stage and check on real logins', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof importHarness>
  const outDir = mkdtempSync(join(tmpdir(), 'bts-report-'))
  const dir = fixtureCopy()

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres))
    await seedIdentities(db)
    await db.centre.update({ where: { id: jih }, data: { status: 'prelive' } })
    harness = importHarness(context)
  }, 120_000)

  afterAll(async () => {
    removeFolder(dir)
    rmSync(outDir, { recursive: true, force: true })
    await context.close()
  })

  it('stages the fixture, checks it twice with the same answer, and a step sees only its own centre', async () => {
    const staff = await inCentre(db, jih, (tx) => tx.staffMember.findFirstOrThrow({ where: { centreId: jih } }))
    changeManifest(dir, { actingStaffMemberId: staff.id })
    const grantId = await createSupportGrant(db, 'active', { centreId: jih })

    const { batchId, counts } = await harness.stage({ centreSlug: 'jih', grantId, dir })
    const first = await harness.check({ batchId, outDir })
    const second = await harness.check({ batchId, outDir })

    expect(counts.customers).toBe(327)
    expect(second.reportSha8).toBe(first.reportSha8)
    expect(first.blockerCount).toBeGreaterThan(0)
    const batch = await inCentre(db, jih, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
    expect(batch.status).toBe('dry_run_reported')
    expect((batch.counts as unknown as BatchCounts).check?.skipCount).toBe(first.skipCount)
    // G1: without the right ANALYZE only warns, and the next batch's statements plan nested loops over the whole table.
    const [analyzed] = await db.$queryRaw<{ last_analyze: Date | null }[]>`
      SELECT last_analyze FROM pg_stat_all_tables WHERE schemaname = 'import_staging' AND relname = 'row'`
    expect(analyzed?.last_analyze).toBeInstanceOf(Date)

    const stagedIn = (centreId: string) =>
      harness.inCls(() =>
        context.get(ImportDb).step(centreId, async (tx) => {
          const [row] = await tx.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM import_staging."row"`
          return row?.count
        }),
      )
    await expect(stagedIn(sever)).resolves.toBe(0)
    await expect(stagedIn(jih)).resolves.toBeGreaterThan(5_000)
  }, 300_000)

  it('--grant replaces the batch’s grant under bts_import', async () => {
    const first = await createSupportGrant(db, 'active', { centreId: jih })
    const folder = fixtureCopy()
    try {
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId: first, dir: folder })
      const next = await createSupportGrant(db, 'active', { centreId: jih })
      await harness.check({ batchId, grantId: next, outDir })
      const batch = await inCentre(db, jih, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch.supportGrantId).toBe(next)
    } finally {
      removeFolder(folder)
    }
  }, 300_000)
})
