import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportPurgeTask } from '../../src/import/cron/import-purge.task'
import { ImportDb } from '../../src/import/db/import-db.service'
import { ImportFileStore } from '../../src/import/files/import-file.store'
import { ArchiveSourceService } from '../../src/import/source/archive-source'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import { commitHarness, freshCentre, profileOf } from '../utils/import-commit.utils'
import { BYSTANDER, eraseProfile, mergeProfiles, personWithRows } from '../utils/import-erasure.utils'

const LOOSE = { strict: false }
const DAY_MS = 86_400_000

/**
 * Data migration plan P4, on real logins: what the erasure and the merge do under `bts_app`, which has only column rights on
 * staging and the import's tables; `archive-source` under `bts_import`; the purge under `bts_platform`. PGlite's superuser
 * proves none of it. Runs only under `npm run test:e2e:pg`.
 */
describe('Import erasure, merge, archive and purge on real logins', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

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

  it('the erasure, as bts_app: refs and staging gone, tombstones written, payment cleared; then archived as bts_import', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(centre, harness.folder(personWithRows('K-1', 'jana@example.com')))
    const { id: profileId } = await profileOf(db, centre.id, 'K-1')
    await inCentre(db, centre.id, (tx) =>
      tx.importedPayment.create({
        data: {
          centreId: centre.id,
          customerProfileId: profileId,
          importBatchId: batchId,
          paidAt: new Date(),
          amountMinor: 5_000,
          currency: 'CZK',
          methodLabel: 'Hotově',
          reference: 'VS-1',
        },
      }),
    )

    await eraseProfile(context, harness, centre.id, profileId)

    const state = await inCentre(db, centre.id, async (tx) => ({
      refs: await tx.externalRef.count({ where: { entityId: profileId } }),
      tombstones: await tx.importTombstone.count({ where: { centreId: centre.id } }),
      payment: await tx.importedPayment.findFirstOrThrow({ where: { customerProfileId: profileId } }),
    }))
    expect(state.refs).toBe(0)
    expect(state.tombstones).toBe(2)
    expect(state.payment).toMatchObject({ amountMinor: 5_000, methodLabel: null, reference: null })
    expect(
      (await stagedRows(db, centre.id, batchId)).map((row) => row.external_id ?? row.raw.customer_id).sort(),
    ).toEqual(['K-ZUSTAVA', 'K-ZUSTAVA', 'N-ZUSTAVA'])

    await expect(
      harness.inCls(() =>
        context.get(ArchiveSourceService, LOOSE).run({ centreSlug: centre.slug, sourceLabel: 'fake' }),
      ),
    ).resolves.toBe(2)
  }, 120_000)

  it('the merge, as bts_app in a tenant transaction', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, harness.folder(personWithRows('K-1', 'jana@example.com')))
    const survivor = await profileOf(db, centre.id, BYSTANDER.id)
    const duplicate = await profileOf(db, centre.id, 'K-1')
    const { moved } = await mergeProfiles(db, centre.id, survivor.id, duplicate.id)
    expect(moved).toEqual({ importRefs: 1, importedPayments: 0 })
  }, 120_000)

  it('the purge, as bts_platform: staging, files and the report of a batch past its dates', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(centre, harness.folder(personWithRows('K-1', 'jana@example.com')))
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: batchId }, data: { committedAt: new Date(Date.now() - 31 * DAY_MS) } }),
    )
    const task = new ImportPurgeTask(
      context.get(ClsService, LOOSE),
      context.get(ImportDb, LOOSE),
      context.get(ImportFileStore, LOOSE),
      context.get(DocumentBytes, LOOSE),
      context.get(CustomLogger, LOOSE),
    )

    await task.run(new Date(Date.now() + 121 * DAY_MS))

    expect(await stagedRows(db, centre.id, batchId)).toEqual([])
    const batch = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
    expect(batch.purgedAt).not.toBeNull()
    expect(batch.reportDocumentId).toBeNull()
  }, 120_000)
})
