import { Inject, Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { setTimeout as sleep } from 'node:timers/promises'

import { CentreStatus, ImportBatchStatus, SnapshotStatus } from '../../../generated/prisma'
import { AppException } from '../../common/exceptions/app.exception'
import { readCatalog } from '../../platform/snapshots/catalog'
import { assertErasuresReapplied, DataJobFailure, DataJobRunner } from '../../platform/snapshots/data-job.runner'
import { RestoreService } from '../../platform/snapshots/restore.service'
import { SnapshotService } from '../../platform/snapshots/snapshot.service'
import { ImportAudit, REVERT_STARTED } from '../audit/import-audit'
import { ImportDb, TenantTx } from '../db/import-db.service'
import { ImportedPdfs } from '../files/imported-pdfs'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'

/** Plan P12: how long `revert` waits between the suspend and the restore. 0 in tests. */
export const IMPORT_STATUS_SETTLE_MS = Symbol('IMPORT_STATUS_SETTLE_MS')
/** The api's `CentreResolver` keeps a centre's status for 60 s, in its own process, where a CLI can't reach. */
export const STATUS_SETTLE_MS = 65_000

export interface RevertInput {
  batchId: string
  /** `--grant`: continue on a new grant (plan, I8's note). */
  grantId?: string
}

export interface RevertResult {
  snapshotId: string
  /** Sources archived behind the snapshot, which it brings back unarchived (I12's note). The operator archives them again. */
  sourcesUnarchived: number
}

interface LoadedBatch {
  id: string
  centreId: string
  status: ImportBatchStatus
  supportGrantId: string
  preImportSnapshotId: string | null
  wentLiveAt: Date | null
  createdAt: Date
  centre: { status: CentreStatus }
}

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

const windowClosed = () =>
  new ImportRefusal(
    'UNDO_WINDOW_CLOSED',
    'This centre has been active since the snapshot, so a restore would delete what customers did. Fix it forward with another batch.',
  )

const stopped = (code: string) =>
  new ImportRefusal(
    'RESTORE_FAILED',
    `The restore stopped: ${code}. The centre stays suspended. Fix the cause and run revert again, or run prelive to let its staff back in.`,
  )

/**
 * Data migration design §8.3, plan P12, P16: `revert`. The grant, then the window, then everything else that would stop it, all
 * before the centre changes. Then suspend, wait for the api's cache, restore, `reverted`, back to `prelive`.
 *
 * The restore brings the batch back as it was before its first write: `dry_run_reported`, no snapshot id, so the corrected
 * re-commit takes a new one, and only then is `reverted` written. A revert that stopped after the restore has lost that id, and
 * reads it from its own audit entry.
 */
@Injectable()
export class RevertService {
  constructor(
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly snapshots: SnapshotService,
    private readonly restores: RestoreService,
    private readonly runner: DataJobRunner,
    private readonly pdfs: ImportedPdfs,
    @Inject(IMPORT_STATUS_SETTLE_MS) private readonly settleMs: number,
  ) {}

  async run(input: RevertInput): Promise<RevertResult> {
    const batch = await this.loadBatch(input.batchId)
    const { centreId, id: batchId } = batch
    const grant = await this.db.step(centreId, (tx) =>
      this.grants.assertForBatch(tx, this.audit, batch, input.grantId ?? null),
    )
    const snapshotId = await this.snapshotToRestore(batch)
    const takenAt = await this.assertWindow(batch, snapshotId)
    await this.assertRestorable(batch, snapshotId, takenAt)
    const scope = { centreId, batchId, actorAccountId: grant.granteeAccountId }
    const archivedBefore = await this.db.platform(async (tx) => {
      await tx.centre.updateMany({
        where: { id: centreId, status: CentreStatus.prelive },
        data: { status: CentreStatus.suspended, suspendedAt: new Date() },
      })
      if (batch.centre.status === CentreStatus.prelive) {
        await this.audit.recordCentreStatus(tx, scope, CentreStatus.prelive, CentreStatus.suspended)
      }
      await this.audit.recordRevertStarted(tx, scope, snapshotId)
      const archived = await tx.importSource.findMany({
        where: { centreId, archivedAt: { not: null } },
        select: { id: true },
      })
      return archived.map(({ id }) => id)
    })
    // Review focus 12: a staff write from a cached `prelive` must not land during the restore.
    if (this.settleMs > 0) await sleep(this.settleMs)
    try {
      await this.restores.restoreForImport(snapshotId, grant.granteeAccountId)
    } catch (err) {
      if (err instanceof DataJobFailure || err instanceof AppException) throw stopped(err.code)
      throw err
    }
    await this.pdfs.removeUnnamed(centreId, batchId)
    const sourcesUnarchived = await this.finish(scope, archivedBefore)
    return { snapshotId, sourcesUnarchived }
  }

  private async loadBatch(batchId: string): Promise<LoadedBatch> {
    if (!isUUID(batchId)) throw batchNotFound()
    const batch = await this.db.platform((tx) =>
      tx.importBatch.findUnique({
        where: { id: batchId },
        select: {
          id: true,
          centreId: true,
          status: true,
          supportGrantId: true,
          preImportSnapshotId: true,
          wentLiveAt: true,
          createdAt: true,
          centre: { select: { status: true } },
        },
      }),
    )
    if (!batch) throw batchNotFound()
    return batch
  }

  /** The batch's own, or, after a revert that stopped behind the restore, the one that revert said it would restore. */
  private async snapshotToRestore(batch: LoadedBatch): Promise<string> {
    if (batch.preImportSnapshotId) return batch.preImportSnapshotId
    const last = await this.db.platform((tx) =>
      tx.auditLogEntry.findFirst({
        where: {
          entityType: 'ImportBatch',
          entityId: batch.id,
          OR: [
            { newValues: { path: ['action'], equals: REVERT_STARTED } },
            { newValues: { path: ['action'], equals: 'revert' } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { newValues: true },
      }),
    )
    const values = last?.newValues as { action?: string; snapshotId?: string } | null | undefined
    if (values?.action === REVERT_STARTED && values.snapshotId) return values.snapshotId
    throw new ImportRefusal('NOTHING_TO_REVERT', `A batch that is ${batch.status} has written nothing to undo.`)
  }

  /**
   * Design §8.3: no customer or real payment exists that a restore would delete, because the centre has not been active since
   * the snapshot. The log is append-only, so a restore can't lose the answer, and a console entry has no centre: the platform
   * client reads both.
   */
  private async assertWindow(batch: LoadedBatch, snapshotId: string): Promise<Date> {
    if (batch.wentLiveAt || batch.centre.status === CentreStatus.active) throw windowClosed()
    const { centreId } = batch
    return this.db.platform(async (tx) => {
      const snapshot = await tx.centreSnapshot.findFirst({
        where: { id: snapshotId, centreId },
        select: { createdAt: true },
      })
      if (!snapshot) throw snapshotGone()
      const wentActive = await tx.auditLogEntry.count({
        where: {
          entityType: 'Centre',
          entityId: centreId,
          createdAt: { gt: snapshot.createdAt },
          newValues: { path: ['status'], equals: CentreStatus.active },
        },
      })
      if (wentActive > 0) throw windowClosed()
      return snapshot.createdAt
    })
  }

  /** What would stop the restore, asked while the centre is still as it was: a refusal here leaves everything alone. */
  private async assertRestorable(batch: LoadedBatch, snapshotId: string, takenAt: Date): Promise<void> {
    const row = await this.snapshots.findRow(snapshotId)
    const manifest = await this.snapshots.getManifest(snapshotId)
    const expired = row?.expiresAt ? row.expiresAt.getTime() <= Date.now() : false
    if (row?.status !== SnapshotStatus.ready || expired || !manifest) throw snapshotGone()
    const { centreId } = batch
    await this.db.platform(async (tx) => {
      if ((await readCatalog(tx)).schemaFingerprint !== manifest.schemaFingerprint) {
        throw new ImportRefusal(
          'SCHEMA_CHANGED',
          'The database schema changed since the snapshot, so it cannot be restored. Fix it forward with another batch.',
        )
      }
      // ADR-0126: going live with the gateway is one-way, and the restore would put the merchant back in test.
      const wentLive = await tx.paymentGatewayAccount.count({ where: { centreId, wentLiveAt: { gt: takenAt } } })
      if (wentLive > 0) {
        throw new ImportRefusal(
          'GATEWAY_WENT_LIVE',
          'The payment gateway went live after this snapshot and that has no way back. Fix it forward with another batch.',
        )
      }
      const later = await this.laterWrittenBatches(tx, batch, takenAt)
      if (later > 0) {
        throw new ImportRefusal(
          'LATER_BATCH_WRITTEN',
          'A later batch of this centre was written. Revert that one first.',
        )
      }
    }, 'long')
    await this.assertNoDataJob(centreId)
  }

  private async laterWrittenBatches(tx: TenantTx, batch: LoadedBatch, takenAt: Date): Promise<number> {
    const others = await tx.importBatch.findMany({
      where: { centreId: batch.centreId, id: { not: batch.id }, preImportSnapshotId: { not: null } },
      select: { preImportSnapshotId: true },
    })
    const ids = others.flatMap(({ preImportSnapshotId: id }) => (id ? [id] : []))
    return tx.centreSnapshot.count({ where: { id: { in: ids }, createdAt: { gt: takenAt } } })
  }

  /** A commit still running holds the session lock, and a job its row: neither should meet a centre suspended under it. */
  private async assertNoDataJob(centreId: string): Promise<void> {
    try {
      await this.db.platform((tx) => this.runner.claim(tx, centreId))
    } catch (err) {
      if (err instanceof AppException) {
        throw new ImportRefusal(err.code, 'Another data job is running for this centre. Try again when it ends.')
      }
      throw err
    }
  }

  /** The restored batch says `dry_run_reported`; this says what happened to it. Answers how many sources came back open. */
  private async finish(
    scope: { centreId: string; batchId: string; actorAccountId: string },
    archivedBefore: readonly string[],
  ): Promise<number> {
    const { centreId, batchId } = scope
    return this.db.platform(async (tx) => {
      try {
        await assertErasuresReapplied(tx, centreId)
      } catch (err) {
        if (err instanceof AppException) throw stopped(err.code)
        throw err
      }
      await tx.importBatch.update({ where: { id: batchId }, data: { status: ImportBatchStatus.reverted } })
      await tx.centre.updateMany({
        where: { id: centreId, status: CentreStatus.suspended },
        data: { status: CentreStatus.prelive, suspendedAt: null },
      })
      await this.audit.recordCentreStatus(tx, scope, CentreStatus.suspended, CentreStatus.prelive)
      await this.audit.record(tx, scope, 'revert', {})
      return tx.importSource.count({ where: { centreId, id: { in: [...archivedBefore] }, archivedAt: null } })
    })
  }
}

function snapshotGone(): ImportRefusal {
  return new ImportRefusal(
    'SNAPSHOT_GONE',
    'The snapshot of this batch is no longer there to restore. Nothing changed. Fix it forward with another batch.',
  )
}
