import { INestApplicationContext } from '@nestjs/common'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { IMPORT_STATUS_SETTLE_MS } from '../../src/import/revert/revert.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun, withDatabase } from '../pg-db'
import { inCentre } from '../utils/centre.utils'
import { changeManifest } from '../utils/import.utils'
import { changeRows, commitHarness, freshCentre, miniFixture, reviewedByAdmin } from '../utils/import-commit.utils'

/**
 * Data migration plan P3, P4, P6, on real logins, which PGlite's superuser can't prove: `verify` reads every live table it names
 * and writes its batch as `bts_import`, `golive` opens on the platform client, a `revert` on `bts_platform` restores as a real
 * restore does, and a commit still holding its session lock stops a revert before the centre changes. Runs only under
 * `npm run test:e2e:pg`.
 */
describe('Import verify, revert and golive on real logins', () => {
  const run = readPgSmokeRun()
  if (!run) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres, [
      { provide: IMPORT_STATUS_SETTLE_MS, useValue: 0 },
    ]))
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  const committed = async (change: (dir: string) => void = () => undefined) => {
    const centre = await freshCentre(db)
    const dir = harness.remember(miniFixture(10))
    change(dir)
    changeManifest(dir, { controlTotals: {} })
    const { batchId } = await harness.commitFolder(centre, dir)
    return { centre, batchId }
  }

  it('centre modules: a module off with something live holds the gate, read in its own tenant step beside the platform one', async () => {
    const { centre, batchId } = await committed((dir) => {
      rmSync(join(dir, 'credit_balances.csv'))
      // Money paid in the old system goes back to credit whatever the policy says, so only unpaid bookings name the policy alone.
      changeRows(dir, 'bookings', (row) => (row.status === 'upcoming' ? { ...row, paid_amount: '0' } : row))
    })
    await reviewedByAdmin(db, centre.id)
    await expect(harness.verify(batchId)).resolves.toMatchObject({ differences: 0 })
    await db.centre.update({ where: { id: centre.id }, data: { moduleCredit: false } })
    await expect(harness.golive({ centreSlug: centre.slug, confirm: true, dropPending: false })).rejects.toMatchObject({
      code: 'GATE_REFUSED',
      message: expect.stringContaining('MODULE_OFF_LIVE: Module credit is off, but holds refund_to_credit.'),
    })
    const { status } = await db.centre.findUniqueOrThrow({ where: { id: centre.id }, select: { status: true } })
    expect(status).toBe('prelive')
  }, 180_000)

  it('verify as bts_import is all zero, the gate passes, and the centre opens', async () => {
    const { centre, batchId } = await committed()

    const { differences, spotCheckIds } = await harness.verify(batchId)

    expect(differences).toBe(0)
    expect(spotCheckIds.length).toBeGreaterThan(0)
    await reviewedByAdmin(db, centre.id)
    await harness.golive({ centreSlug: centre.slug, confirm: true, dropPending: false })
    const { status } = await db.centre.findUniqueOrThrow({ where: { id: centre.id } })
    expect(status).toBe('active')
    await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'UNDO_WINDOW_CLOSED' })
  }, 240_000)

  it('revert restores on the real logins: a new import table reads as a table to delete, and a re-commit works', async () => {
    const { centre, batchId } = await committed()
    expect(await inCentre(db, centre.id, (tx) => tx.booking.count({ where: { centreId: centre.id } }))).toBeGreaterThan(
      0,
    )

    await harness.revert({ batchId })

    await inCentre(db, centre.id, async (tx) => {
      expect(await tx.booking.count({ where: { centreId: centre.id } })).toBe(0)
      expect(await tx.externalRef.count({ where: { centreId: centre.id } })).toBe(0)
      expect(await tx.importedPayment.count({ where: { centreId: centre.id } })).toBe(0)
      expect((await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } })).status).toBe('reverted')
    })
    expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).status).toBe('prelive')
    const report = await harness.check({ batchId, outDir: harness.outDir })
    await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
    expect(await inCentre(db, centre.id, (tx) => tx.booking.count({ where: { centreId: centre.id } }))).toBeGreaterThan(
      0,
    )
  }, 240_000)

  it('a commit holding the centre stops a revert, and the centre stays as it was', async () => {
    const { centre, batchId } = await committed()
    const [{ name } = { name: '' }] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`
    const holder = new Client({ connectionString: withDatabase(run.ownerUrl, name) })
    await holder.connect()
    try {
      await holder.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [`centre-data:${centre.id}`])
      await expect(harness.revert({ batchId })).rejects.toMatchObject({ code: 'DATA_JOB_RUNNING' })
    } finally {
      await holder.end()
    }
    expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).status).toBe('prelive')
  }, 240_000)
})
