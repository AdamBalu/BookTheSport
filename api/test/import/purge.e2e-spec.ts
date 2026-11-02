import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportCronModule } from '../../src/import/cron/import-cron.module'
import { ImportPurgeTask } from '../../src/import/cron/import-purge.task'
import { ImportDb } from '../../src/import/db/import-db.service'
import { ImportFileStore } from '../../src/import/files/import-file.store'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import { commitHarness, customersCsv, FreshCentre, freshCentre } from '../utils/import-commit.utils'

const DAY_MS = 86_400_000
const LOOSE = { strict: false }
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS)
const daysAhead = (days: number): Date => new Date(Date.now() + days * DAY_MS)
const ONE_CUSTOMER = {
  customers: customersCsv({ id: 'K-1', first_name: 'Jana', last_name: 'Nováková', email: 'jana.purge@example.com' }),
}

/** Data migration design §12, §17.2, plan M19, review focus 14. */
describe('Import: purge', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let task: ImportPurgeTask
  let logger: CustomLogger

  const batchOf = (centre: FreshCentre, batchId: string) =>
    inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
  const storeDirOf = (batchId: string): string =>
    join(resolve(context.get(AppConfigService, LOOSE).importStoreDir), batchId)
  const reportOf = async (centre: FreshCentre, documentId: string) =>
    inCentre(db, centre.id, (tx) => tx.document.findUnique({ where: { id: documentId } }))
  /** Rows, files and a report on disk, committed `days` ago. */
  const committedDaysAgo = async (centre: FreshCentre, days: number) => {
    const { batchId } = await harness.commitFolder(centre, harness.folder(ONE_CUSTOMER))
    await inCentre(db, centre.id, (tx) =>
      tx.importBatch.update({ where: { id: batchId }, data: { committedAt: daysAgo(days) } }),
    )
    const { reportDocumentId } = await batchOf(centre, batchId)
    if (reportDocumentId === null) throw new Error('A checked batch has a report.')
    return { batchId, reportDocumentId }
  }
  /** Prisma's `@updatedAt` would overwrite the date, so raw SQL. */
  const lastUsedDaysAgo = (centre: FreshCentre, batchId: string, days: number) =>
    inCentre(
      db,
      centre.id,
      (tx) => tx.$executeRaw`UPDATE import_batch SET updated_at = ${daysAgo(days)} WHERE id = ${batchId}::uuid`,
    )

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
    logger = context.get(CustomLogger, LOOSE)
    task = new ImportPurgeTask(
      context.get(ClsService, LOOSE),
      context.get(ImportDb, LOOSE),
      context.get(ImportFileStore, LOOSE),
      context.get(DocumentBytes, LOOSE),
      logger,
    )
  }, 120_000)

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('boots as the cron does, from its own module', async () => {
    const booted = await createTestTaskContext(ImportCronModule)
    await expect(booted.context.get(ImportPurgeTask).run()).resolves.toBeUndefined()
    await booted.context.close()
  }, 120_000)

  describe('by date', () => {
    it('31 days after the commit: staging and files go, purgedAt set, the batch and its report stay', async () => {
      const centre = await freshCentre(db)
      const { batchId, reportDocumentId } = await committedDaysAgo(centre, 31)
      expect(await stagedRows(db, centre.id, batchId)).toHaveLength(1)
      expect(existsSync(storeDirOf(batchId))).toBe(true)

      await task.run()

      expect(await stagedRows(db, centre.id, batchId)).toEqual([])
      expect(existsSync(storeDirOf(batchId))).toBe(false)
      const batch = await batchOf(centre, batchId)
      expect(batch.purgedAt).not.toBeNull()
      expect(batch.status).toBe('committed')
      expect(batch.reportDocumentId).toBe(reportDocumentId)
      expect(await reportOf(centre, reportDocumentId)).not.toBeNull()
    }, 90_000)

    it('29 days after the commit: nothing', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await committedDaysAgo(centre, 29)
      await task.run()
      expect(await stagedRows(db, centre.id, batchId)).toHaveLength(1)
      expect(existsSync(storeDirOf(batchId))).toBe(true)
      expect((await batchOf(centre, batchId)).purgedAt).toBeNull()
    }, 90_000)

    it('a batch never committed: 30 days after its last use, not its creation', async () => {
      const centre = await freshCentre(db)
      const old = await harness.prepare(centre, harness.folder(ONE_CUSTOMER))
      const recent = await harness.prepare(centre, harness.folder(ONE_CUSTOMER))
      await lastUsedDaysAgo(centre, old.batchId, 31)
      await lastUsedDaysAgo(centre, recent.batchId, 2)

      await task.run()

      expect(await stagedRows(db, centre.id, old.batchId)).toEqual([])
      expect((await batchOf(centre, old.batchId)).purgedAt).not.toBeNull()
      expect(await stagedRows(db, centre.id, recent.batchId)).toHaveLength(1)
      expect((await batchOf(centre, recent.batchId)).purgedAt).toBeNull()
    }, 90_000)

    it('a committed batch goes by its commit, whatever touched the row since', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await committedDaysAgo(centre, 5)
      await lastUsedDaysAgo(centre, batchId, 40)
      await task.run()
      expect((await batchOf(centre, batchId)).purgedAt).toBeNull()
    }, 90_000)

    it('the report past its retainUntil: reportDocumentId cleared first, then its row and bytes', async () => {
      const centre = await freshCentre(db)
      const { batchId, reportDocumentId } = await committedDaysAgo(centre, 5)
      const document = await reportOf(centre, reportDocumentId)
      const storageKey = String(document?.storageKey)
      expect(document?.sensitivity).toBe('internal')
      expect(document?.retainUntil?.getTime()).toBeGreaterThan(daysAhead(100).getTime())
      const bytes = context.get(DocumentBytes, LOOSE)
      expect(await bytes.exists(storageKey)).toBe(true)

      await task.run(daysAhead(121))

      const batch = await batchOf(centre, batchId)
      expect(batch.reportDocumentId).toBeNull()
      // The hash stays: the record of which report this batch went on.
      expect(batch.reportSha256).not.toBeNull()
      expect(await reportOf(centre, reportDocumentId)).toBeNull()
      expect(await bytes.exists(storageKey)).toBe(false)
    }, 90_000)

    it('a report whose bytes cannot go keeps its row and its link, for the next run', async () => {
      const centre = await freshCentre(db)
      const { batchId, reportDocumentId } = await committedDaysAgo(centre, 5)
      const bytes = context.get(DocumentBytes, LOOSE)
      const real = bytes.delete.bind(bytes)
      const spy = jest.spyOn(bytes, 'delete').mockRejectedValue(new Error('disk'))

      await expect(task.run(daysAhead(121))).rejects.toThrow('could not be purged')

      expect((await batchOf(centre, batchId)).reportDocumentId).toBe(reportDocumentId)
      expect(await reportOf(centre, reportDocumentId)).not.toBeNull()
      spy.mockImplementation(real)
      await task.run(daysAhead(121))
      expect(await reportOf(centre, reportDocumentId)).toBeNull()
    }, 90_000)
  })

  describe('other batches and later runs', () => {
    it("another batch and another centre's are untouched", async () => {
      const centre = await freshCentre(db)
      const other = await freshCentre(db)
      const due = await committedDaysAgo(centre, 31)
      const mine = await committedDaysAgo(other, 1)
      const report = await reportOf(other, mine.reportDocumentId)

      await task.run()

      expect(await stagedRows(db, centre.id, due.batchId)).toEqual([])
      expect(await stagedRows(db, other.id, mine.batchId)).toHaveLength(1)
      expect(existsSync(storeDirOf(mine.batchId))).toBe(true)
      expect(await reportOf(other, mine.reportDocumentId)).toEqual(report)
      expect((await batchOf(other, mine.batchId)).purgedAt).toBeNull()
    }, 90_000)

    it('runs again with nothing to do, and the first run keeps its date', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await committedDaysAgo(centre, 31)
      await task.run()
      const { purgedAt } = await batchOf(centre, batchId)

      await task.run()

      expect((await batchOf(centre, batchId)).purgedAt).toEqual(purgedAt)
    }, 90_000)

    it('a purged batch takes no more commands', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(centre, harness.folder(ONE_CUSTOMER))
      await lastUsedDaysAgo(centre, batchId, 31)
      await task.run()

      await expect(harness.check({ batchId, outDir: harness.outDir })).rejects.toMatchObject({ code: 'BATCH_PURGED' })
      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'BATCH_PURGED' })
    }, 90_000)

    it('a batch a restore took back: its staging rows and files go at once, since nothing else ever would', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(centre, harness.folder(ONE_CUSTOMER))
      await inCentre(db, centre.id, async (tx) => {
        await tx.importBatch.update({ where: { id: batchId }, data: { reportDocumentId: null } })
        await tx.importBatch.delete({ where: { id: batchId } })
      })
      expect(await stagedRows(db, centre.id, batchId)).toHaveLength(1)

      await task.run()

      expect(await stagedRows(db, centre.id, batchId)).toEqual([])
      expect(existsSync(storeDirOf(batchId))).toBe(false)
    }, 90_000)
  })

  describe('a failure', () => {
    it('one failure continues with the others and exits non-zero', async () => {
      const centre = await freshCentre(db)
      const failing = await committedDaysAgo(centre, 31)
      const other = await freshCentre(db)
      const fine = await committedDaysAgo(other, 31)
      const store = context.get(ImportFileStore, LOOSE)
      const real = store.deleteBatch.bind(store)
      jest
        .spyOn(store, 'deleteBatch')
        .mockImplementation((batchId) =>
          batchId === failing.batchId ? Promise.reject(new Error('disk')) : real(batchId),
        )
      const logged = jest.spyOn(logger, 'error')

      await expect(task.run()).rejects.toThrow('1 import batch(es) could not be purged.')

      expect((await batchOf(centre, failing.batchId)).purgedAt).toBeNull()
      expect((await batchOf(other, fine.batchId)).purgedAt).not.toBeNull()
      expect(await stagedRows(db, other.id, fine.batchId)).toEqual([])
      expect(logged).toHaveBeenCalledWith({
        message: 'An import batch could not be purged',
        code: 'IMPORT_PURGE_FAILED',
        batchId: failing.batchId,
        reason: 'Error',
      })

      jest.restoreAllMocks()
      await task.run()
      expect((await batchOf(centre, failing.batchId)).purgedAt).not.toBeNull()
      expect(existsSync(storeDirOf(failing.batchId))).toBe(false)
    }, 120_000)

    it('logs counts only: no name, e-mail or source id', async () => {
      const centre = await freshCentre(db)
      await committedDaysAgo(centre, 31)
      const logged = jest.spyOn(logger, 'log')

      await task.run()

      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'IMPORT_PURGE_DONE', batches: expect.any(Number) as number, failed: 0 }),
      )
      const text = JSON.stringify(logged.mock.calls)
      for (const value of ['Jana', 'Nováková', 'jana.purge@example.com', 'K-1']) expect(text).not.toContain(value)
    }, 90_000)
  })

  describe('a half-written batch (review M6)', () => {
    const halfWritten = async (data: { status: 'failed' | 'committing' | 'dry_run_reported'; snapshot: boolean }) => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(centre, harness.folder(ONE_CUSTOMER))
      await inCentre(db, centre.id, (tx) =>
        tx.importBatch.update({
          where: { id: batchId },
          data: { status: data.status, preImportSnapshotId: data.snapshot ? randomUUID() : null },
        }),
      )
      await lastUsedDaysAgo(centre, batchId, 40)
      return { centre, batchId }
    }

    it.each([
      ['failed', { status: 'failed', snapshot: true }],
      ['committing', { status: 'committing', snapshot: true }],
      ['re-checked after failing', { status: 'dry_run_reported', snapshot: true }],
    ] as const)(
      '%s, idle 40 days: kept, because every command refuses a purged batch',
      async (_, shape) => {
        const warn = jest.spyOn(logger, 'warn')
        const { centre, batchId } = await halfWritten(shape)

        await task.run()

        expect((await batchOf(centre, batchId)).purgedAt).toBeNull()
        expect((await stagedRows(db, centre.id, batchId)).length).toBeGreaterThan(0)
        expect(existsSync(storeDirOf(batchId))).toBe(true)
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'IMPORT_PURGE_HELD_BACK' }))
        warn.mockRestore()
      },
      120_000,
    )

    it('a failed batch that wrote nothing is kept too, and the way out still works: check, then commit', async () => {
      const { centre, batchId } = await halfWritten({ status: 'failed', snapshot: false })

      await task.run()

      const report = await harness.check({ batchId, outDir: harness.outDir })
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      expect((await batchOf(centre, batchId)).status).toBe('committed')
    }, 120_000)

    it('a batch checked and never written still goes after 30 days', async () => {
      const { centre, batchId } = await halfWritten({ status: 'dry_run_reported', snapshot: false })

      await task.run()

      expect((await batchOf(centre, batchId)).purgedAt).not.toBeNull()
    }, 120_000)
  })
})
