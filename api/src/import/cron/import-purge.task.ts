import { Injectable } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { ImportBatchStatus } from '../../../generated/prisma'
import { Task } from '../../cron/utils/run-task'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { STAGING } from '../check/cross-row.sql'
import { ImportDb } from '../db/import-db.service'
import { ImportFileStore } from '../files/import-file.store'

const DAY_MS = 86_400_000
/** Design §12. */
const RETENTION_DAYS = 30
/** Rows per transaction: a batch of 600 000 rows never holds one open for long. */
const DELETE_CHUNK = 10_000
/** A batch `commit` may have written to, as the go-live gate reads it (`BATCH_HALF_WRITTEN`). */
const HALF_WRITTEN = [ImportBatchStatus.committing, ImportBatchStatus.failed]
const UNWRITTEN = { OR: [{ preImportSnapshotId: null }, { status: ImportBatchStatus.reverted }] }

interface PurgeCounts {
  batches: number
  stagingRows: number
  reports: number
  orphans: number
  failed: number
}

/**
 * Data migration design §12, plan M19: what a centre handed over goes 30 days after the batch's last commit, or after its last
 * use when never written: its staging rows and encrypted files. A half-written batch stays until it is finished or reverted. The report (`internal`, so in no sweep) goes when its own
 * `retainUntil` passes. `ImportBatch` stays, as the record of why opening balances are what they are.
 *
 * Idempotent. Every centre, whatever its status: retention doesn't wait for an opening. A batch that fails is logged and
 * skipped, and the run then fails at the end (`runTask` exits non-zero). Counts and ids only (NFR-11). Run daily by
 * `src/cron/import-purge.ts`.
 *
 * It deletes for good, so it stays out of `npm run notifications:loop`, as `customer-anonymise` does.
 */
@Injectable()
export class ImportPurgeTask implements Task {
  constructor(
    private readonly cls: ClsService,
    private readonly db: ImportDb,
    private readonly files: ImportFileStore,
    private readonly bytes: DocumentBytes,
    private readonly logger: CustomLogger,
  ) {}

  run(now: Date = new Date()): Promise<void> {
    return this.cls.run(() => this.purge(now))
  }

  private async purge(now: Date): Promise<void> {
    const counts: PurgeCounts = { batches: 0, stagingRows: 0, reports: 0, orphans: 0, failed: 0 }
    await this.warnOfHalfWritten(now)
    await this.eachBatch(await this.dueBatches(now), counts, async (id) => {
      counts.stagingRows += await this.deleteStaging(id)
      await this.files.deleteBatch(id)
      await this.db.platform((tx) => tx.importBatch.updateMany({ where: { id }, data: { purgedAt: now } }))
      counts.batches += 1
    })
    await this.eachBatch(await this.dueReports(now), counts, async (id) => {
      counts.reports += await this.deleteReport(id)
    })
    await this.eachBatch(await this.orphanedBatches(), counts, async (id) => {
      counts.stagingRows += await this.deleteStaging(id)
      await this.files.deleteBatch(id)
      counts.orphans += 1
    })
    this.logger.log({ message: 'Import data past its retention purged', code: 'IMPORT_PURGE_DONE', ...counts })
    if (counts.failed > 0) throw new Error(`${String(counts.failed)} import batch(es) could not be purged.`)
  }

  private async eachBatch(
    ids: readonly string[],
    counts: PurgeCounts,
    fn: (id: string) => Promise<void>,
  ): Promise<void> {
    for (const batchId of ids) {
      try {
        await fn(batchId)
      } catch (err: unknown) {
        // One batch's failure never stops the others; the record names the batch only (no rows, no personal data).
        counts.failed += 1
        this.logger.error({
          message: 'An import batch could not be purged',
          code: 'IMPORT_PURGE_FAILED',
          batchId,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
  }

  private async dueBatches(now: Date): Promise<string[]> {
    const rows = await this.db.platform((tx) =>
      tx.importBatch.findMany({
        where: {
          purgedAt: null,
          OR: [
            { status: ImportBatchStatus.committed, committedAt: { lte: this.cutoff(now) } },
            {
              status: { notIn: [ImportBatchStatus.committed, ...HALF_WRITTEN] },
              updatedAt: { lte: this.cutoff(now) },
              ...UNWRITTEN,
            },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    return rows.map((row) => row.id)
  }

  private cutoff(now: Date): Date {
    return new Date(now.getTime() - RETENTION_DAYS * DAY_MS)
  }

  /**
   * Review M6: every command refuses a purged batch, and the go-live gate refuses a half-written one, so purging it would strand the
   * centre for good. It stays past its 30 days, and this line says so every day until someone runs `commit` or `revert`.
   */
  private async warnOfHalfWritten(now: Date): Promise<void> {
    const rows = await this.db.platform((tx) =>
      tx.importBatch.findMany({
        where: {
          purgedAt: null,
          updatedAt: { lte: this.cutoff(now) },
          NOT: { status: { in: [ImportBatchStatus.committed, ImportBatchStatus.reverted] } },
          OR: [{ status: { in: [...HALF_WRITTEN] } }, { preImportSnapshotId: { not: null } }],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    if (rows.length > 0) {
      this.logger.warn({
        message: 'Half-written import batches are past their retention: run commit or revert',
        code: 'IMPORT_PURGE_HELD_BACK',
        batchIds: rows.map((row) => row.id),
      })
    }
  }

  private async dueReports(now: Date): Promise<string[]> {
    const rows = await this.db.platform((tx) =>
      tx.importBatch.findMany({
        where: { reportDocumentId: { not: null }, reportDocument: { retainUntil: { lte: now } } },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    )
    return rows.map((row) => row.id)
  }

  /**
   * A restore takes back a batch staged after its snapshot, and staging survives it (no FK, design §8.3), so nothing else
   * would ever delete those rows. `stage` writes the batch before its rows, so none of these is a stage still running.
   */
  private async orphanedBatches(): Promise<string[]> {
    const rows = await this.db.platform(
      (tx) =>
        tx.$queryRawUnsafe<{ batch_id: string }[]>(
          `SELECT DISTINCT r.batch_id FROM ${STAGING} r
           WHERE NOT EXISTS (SELECT 1 FROM import_batch b WHERE b.id = r.batch_id)`,
        ),
      'long',
    )
    return rows.map((row) => row.batch_id)
  }

  private async deleteStaging(batchId: string): Promise<number> {
    let total = 0
    for (;;) {
      const deleted = await this.db.platform(
        (tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM ${STAGING}
             WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${STAGING} WHERE batch_id = $1::uuid LIMIT ${String(DELETE_CHUNK)}))`,
            batchId,
          ),
        'long',
      )
      total += deleted
      if (deleted < DELETE_CHUNK) return total
    }
  }

  /**
   * Plan M19: the link first, because the key restricts; then the row and the bytes, in one transaction. A failure at the
   * bytes rolls back and the next run tries again; a missing file is no error.
   */
  private deleteReport(batchId: string): Promise<number> {
    return this.db.platform(async (tx) => {
      const batch = await tx.importBatch.findUniqueOrThrow({
        where: { id: batchId },
        select: { centreId: true, reportDocumentId: true },
      })
      if (batch.reportDocumentId === null) return 0
      await tx.importBatch.update({ where: { id: batchId }, data: { reportDocumentId: null } })
      const { storageKey } = await tx.document.delete({
        where: { centreId_id: { centreId: batch.centreId, id: batch.reportDocumentId } },
        select: { storageKey: true },
      })
      await this.bytes.delete(storageKey)
      return 1
    })
  }
}
