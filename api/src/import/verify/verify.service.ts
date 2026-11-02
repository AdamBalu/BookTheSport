import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'

import { ImportBatchStatus, Prisma } from '../../../generated/prisma'
import { SnapshotService } from '../../platform/snapshots/snapshot.service'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb } from '../db/import-db.service'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { ReportService } from '../report/report.service'
import { VerifyLine } from '../report/sheets'
import { BatchCounts } from '../stage/batch-counts'
import { reconcile, spotCheckIds } from './reconciliation'

export interface VerifyInput {
  batchId: string
  /** `--grant`: continue on a new grant (plan, I8's note). */
  grantId?: string
  outDir: string
}

export interface VerifyResult {
  lines: VerifyLine[]
  differences: number
  spotCheckIds: string[]
  reportPath: string
}

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

/**
 * Data migration design §8.4: `verify`. Reads live tables under RLS against what the batch was given, and writes
 * `reconciliation`, the report's last sheet and `verifiedAt`, which only a run with every difference at 0 sets. A later run that
 * disagrees clears it, so `golive` always reads the latest answer.
 */
@Injectable()
export class VerifyService {
  constructor(
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly reports: ReportService,
    private readonly snapshots: SnapshotService,
  ) {}

  async run(input: VerifyInput): Promise<VerifyResult> {
    if (!isUUID(input.batchId)) throw batchNotFound()
    const batch = await this.db.platform((tx) =>
      tx.importBatch.findUnique({
        where: { id: input.batchId },
        select: {
          id: true,
          centreId: true,
          sourceId: true,
          status: true,
          supportGrantId: true,
          cutoverAt: true,
          committedAt: true,
          purgedAt: true,
          wentLiveAt: true,
          preImportSnapshotId: true,
          counts: true,
          reportDocument: { select: { id: true, storageKey: true } },
          centre: { select: { timezone: true, currency: true, defaultLanguage: true } },
        },
      }),
    )
    if (!batch) throw batchNotFound()
    if (batch.purgedAt) throw new ImportRefusal('BATCH_PURGED', 'This batch was purged: its source totals are gone.')
    if (batch.wentLiveAt)
      throw new ImportRefusal('ALREADY_LIVE', 'This batch went live. Customers have changed things since.')
    const { stage } = batch.counts as unknown as BatchCounts
    if (batch.status !== ImportBatchStatus.committed || !stage || !batch.committedAt || !batch.preImportSnapshotId) {
      throw new ImportRefusal('BATCH_NOT_COMMITTED', `A batch that is ${batch.status} has nothing to verify.`)
    }
    const snapshot = await this.snapshots.findRow(batch.preImportSnapshotId)
    const { centreId } = batch
    const grant = await this.db.step(centreId, (tx) =>
      this.grants.assertForBatch(tx, this.audit, batch, input.grantId ?? null),
    )
    const { lines, spotCheck } = await this.db.step(centreId, async (tx) => {
      const answer = await reconcile(tx, {
        ctx: {
          batchId: batch.id,
          centreId,
          sourceId: batch.sourceId,
          cutoverAt: batch.cutoverAt,
          manifest: stage.manifest,
          defaultLanguage: batch.centre.defaultLanguage,
          currency: batch.centre.currency,
        },
        timezone: batch.centre.timezone,
        stageRows: stage.rows,
        manifest: stage.manifest,
        commitWindow: {
          from: snapshot?.createdAt ?? batch.committedAt ?? new Date(0),
          to: batch.committedAt ?? new Date(),
        },
      })
      return { lines: answer, spotCheck: await spotCheckIds(tx, { batchId: batch.id }) }
    })
    const differences = lines.filter((line) => line.difference !== 0).length
    const written = await this.reports.appendReconciliation({
      centreId,
      batchId: batch.id,
      language: batch.centre.defaultLanguage,
      lines,
      previousStorageKey: batch.reportDocument?.storageKey ?? null,
      outDir: input.outDir,
    })
    try {
      await this.db.step(centreId, async (tx) => {
        const now = new Date()
        await this.reports.record(tx, centreId, written, now)
        await tx.importBatch.update({
          where: { id: batch.id },
          data: {
            reportDocumentId: written.documentId,
            reconciliation: { at: now.toISOString(), lines } as unknown as Prisma.InputJsonObject,
            verifiedAt: differences === 0 ? now : null,
          },
        })
        await this.audit.record(tx, { centreId, batchId: batch.id, actorAccountId: grant.granteeAccountId }, 'verify', {
          lines: lines.length,
          differences,
        })
      })
    } catch (err) {
      await this.reports.discardBytes(written.storageKey)
      throw err
    }
    await this.reports.removeReplaced(centreId, batch.reportDocument?.id ?? null)
    return { lines, differences, spotCheckIds: spotCheck, reportPath: written.path }
  }
}
