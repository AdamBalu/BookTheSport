import { Inject, Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { randomUUID } from 'node:crypto'

import { CentreStatus, ImportBatchStatus, Prisma, SnapshotStatus } from '../../../generated/prisma'
import { readCatalog } from '../../platform/snapshots/catalog'
import { scrubbedError } from '../../platform/snapshots/data-job.runner'
import { SnapshotService } from '../../platform/snapshots/snapshot.service'
import { SESSION_LOCK, SessionLock } from '../../prisma/session-lock'
import { CentreModuleColumns, MODULE_COLUMNS_SELECT, moduleSetOf, modulesOffOf } from '../../tenancy/centre-modules'
import { ImportAudit } from '../audit/import-audit'
import { STAGING } from '../check/cross-row.sql'
import { ImportDb, TenantTx } from '../db/import-db.service'
import { ImportedPdfs } from '../files/imported-pdfs'
import { ImportCurrency } from '../format/format.types'
import { ImportGrantService, LiveImportGrant } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { BatchCounts, StageCounts } from '../stage/batch-counts'
import { closeBatch } from '../steps/closing'
import { IMPORT_STEPS } from '../steps/import-steps'
import { ImportStep, StepContext, StepCounts } from '../steps/step.types'
import { addCounts } from '../steps/step-sql'
import { chunkRanges, SeqRange } from './chunks'
import { assertCommittable, assertReportCurrent, CommittableBatch } from './preconditions'

const LOCK_TIMEOUT_SQLSTATE = '55P03'
const RAW_QUERY_CODE = /Code: `([0-9A-Z]{5})`/
const SQLSTATE = /^[0-9A-Z]{5}$/
const NOTHING: StepCounts = { inserted: 0, updated: 0, refs: 0 }

export interface CommitInput {
  batchId: string
  reportSha8: string
  acceptSkips: number
  /** `--grant`: continue on a new grant (plan, I8's note). */
  grantId?: string
}

/** One step's real writes in this run. A run with nothing to do answers all zero. */
export interface CommitStepResult extends StepCounts {
  file: string
}

export interface CommitResult {
  /** The batch was already written: nothing ran. */
  alreadyCommitted: boolean
  resumed: boolean
  snapshotId: string | null
  steps: CommitStepResult[]
}

/** `ImportBatch.progress`: what a resume reads, in the chunk's own transaction. No person's value. */
interface CommitProgress {
  runId: string
  /** Files whose every chunk is written. */
  done: string[]
  /** The file being written, and the last `seq` written of it. */
  file: string | null
  afterSeq: number
  counts: Record<string, StepCounts>
}

interface LoadedBatch extends CommittableBatch {
  id: string
  centreId: string
  sourceId: string
  supportGrantId: string
  cutoverAt: Date
  progress: CommitProgress | null
  source: { archivedAt: Date | null }
  centre: { status: CentreStatus; currency: ImportCurrency; defaultLanguage: 'cs' | 'en' } & CentreModuleColumns
}

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

const emptyProgress = (runId: string): CommitProgress => ({ runId, done: [], file: null, afterSeq: 0, counts: {} })

const asJson = (progress: CommitProgress): Prisma.InputJsonObject => progress as unknown as Prisma.InputJsonObject

/** The SQLSTATE of a failure: Prisma's own code (`P2010`) only wraps it, in `meta` or in the message. */
const sqlStateOf = (err: unknown): string | null => {
  const { code, meta } = (err ?? {}) as {
    code?: unknown
    meta?: { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown } } }
  }
  const wrapped = meta?.driverAdapterError?.cause?.originalCode ?? meta?.code
  if (typeof wrapped === 'string') return wrapped
  const quoted = RAW_QUERY_CODE.exec(err instanceof Error ? err.message : String(err))?.[1]
  if (quoted) return quoted
  return typeof code === 'string' && SQLSTATE.test(code) && !code.startsWith('P') ? code : null
}

/**
 * Data migration design §8.1, §8.2, plan P9, P16: `commit`. The snapshot first, then the session lock, then the steps in
 * chunks, each one transaction under `bts_import` with its refs and its progress. A failed or dead run resumes from the
 * progress, on the same snapshot, so undo always restores the state before the first write.
 */
@Injectable()
export class CommitService {
  constructor(
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly snapshots: SnapshotService,
    private readonly pdfs: ImportedPdfs,
    @Inject(SESSION_LOCK) private readonly sessionLock: SessionLock,
  ) {}

  async run(input: CommitInput): Promise<CommitResult> {
    const batch = await this.loadBatch(input.batchId)
    if (batch.status === ImportBatchStatus.committed) {
      if (batch.purgedAt) throw new ImportRefusal('BATCH_PURGED', 'This batch was purged. Run stage again.')
      assertReportCurrent(batch, input.reportSha8, input.acceptSkips)
      return {
        alreadyCommitted: true,
        resumed: false,
        snapshotId: batch.preImportSnapshotId,
        steps: IMPORT_STEPS.filter((step) => (batch.counts.stage?.rows[step.file] ?? 0) > 0).map(({ file }) => ({
          file,
          ...NOTHING,
        })),
      }
    }
    const stage = batch.counts.stage
    if (!stage) throw new ImportRefusal('BATCH_INCOMPLETE', 'This batch never finished its stage. Run stage again.')
    await this.assertPreconditions(batch, stage, input)
    const grant = await this.db.step(batch.centreId, (tx) =>
      this.grants.assertForBatch(
        tx,
        this.audit,
        { id: batch.id, centreId: batch.centreId, supportGrantId: batch.supportGrantId },
        input.grantId ?? null,
      ),
    )
    // Plan P16: `preImportSnapshotId` set means something may be written. Only a revert clears it, by restoring the batch.
    const resumed = batch.preImportSnapshotId !== null
    const snapshotId = batch.preImportSnapshotId ?? (await this.takeSnapshot(batch, grant))
    // Plan P9, review focus 15: after the snapshot, whose `claim` would otherwise meet this very lock and refuse.
    const steps = await this.underSessionLock(batch.centreId, async () => {
      // Review L4: the snapshot and the wait for this lock take minutes. What was true before them is asked again, with nothing written.
      const current = await this.loadBatch(batch.id)
      await this.assertPreconditions(current, stage, input)
      return this.write(current, stage, grant, snapshotId)
    })
    return { alreadyCommitted: false, resumed, snapshotId, steps }
  }

  private async loadBatch(batchId: string): Promise<LoadedBatch> {
    if (!isUUID(batchId)) throw batchNotFound()
    const row = await this.db.platform((tx) =>
      tx.importBatch.findUnique({
        where: { id: batchId },
        select: {
          id: true,
          centreId: true,
          sourceId: true,
          status: true,
          supportGrantId: true,
          cutoverAt: true,
          checkedAt: true,
          purgedAt: true,
          reportSha256: true,
          preImportSnapshotId: true,
          counts: true,
          progress: true,
          source: { select: { archivedAt: true } },
          centre: { select: { status: true, currency: true, defaultLanguage: true, ...MODULE_COLUMNS_SELECT } },
        },
      }),
    )
    if (!row) throw batchNotFound()
    return {
      ...row,
      counts: row.counts as unknown as BatchCounts,
      progress: row.progress as unknown as CommitProgress | null,
    }
  }

  private async assertPreconditions(batch: LoadedBatch, stage: StageCounts, input: CommitInput): Promise<void> {
    const { fingerprint, otherBatches, tombstonesSinceCheck } = await this.db.platform(async (tx) => {
      const catalog = await readCatalog(tx)
      const others = await tx.importBatch.findMany({
        where: { centreId: batch.centreId, id: { not: batch.id } },
        select: { status: true, committedAt: true },
      })
      const tombstonesSinceCheck = batch.checkedAt
        ? await tx.importTombstone.count({ where: { centreId: batch.centreId, createdAt: { gt: batch.checkedAt } } })
        : 0
      return { fingerprint: catalog.schemaFingerprint, otherBatches: others, tombstonesSinceCheck }
    }, 'long')
    assertCommittable({
      batch,
      reportSha8: input.reportSha8,
      acceptSkips: input.acceptSkips,
      centreStatus: batch.centre.status,
      schemaFingerprint: fingerprint,
      modulesOff: modulesOffOf(moduleSetOf(batch.centre)),
      sourceArchived: batch.source.archivedAt !== null,
      tombstonesSinceCheck,
      filesWithoutStep: Object.entries(stage.rows)
        .filter(([file, rows]) => rows > 0 && !IMPORT_STEPS.some((step) => step.file === file))
        .map(([file]) => file),
      otherBatches,
    })
  }

  /** Design §8.1: wait until `ready`. A failure stops everything, with nothing written (plan M17: the row is the answer). */
  private async takeSnapshot(batch: LoadedBatch, grant: LiveImportGrant): Promise<string> {
    let snapshotId: string
    try {
      snapshotId = await this.snapshots.exportPreImport(batch.centreId, grant.granteeAccountId)
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code === 'DATA_JOB_RUNNING') {
        throw new ImportRefusal(
          'DATA_JOB_RUNNING',
          'Another data job is running for this centre. Try again when it ends.',
        )
      }
      throw err
    }
    const row = await this.snapshots.findRow(snapshotId)
    if (row?.status !== SnapshotStatus.ready) {
      throw new ImportRefusal(
        'SNAPSHOT_NOT_READY',
        'The snapshot did not finish. Nothing was written. Run commit again.',
      )
    }
    return snapshotId
  }

  /** The lock waits 30 s for a holder, then fails: another commit of this centre is running, which is an answer. */
  private async underSessionLock<T>(centreId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await this.sessionLock.run(`centre-data:${centreId}`, work)
    } catch (err) {
      if (sqlStateOf(err) === LOCK_TIMEOUT_SQLSTATE) {
        throw new ImportRefusal('COMMIT_RUNNING', 'Another data job holds this centre. Try again when it ends.')
      }
      throw err
    }
  }

  private async write(
    batch: LoadedBatch,
    stage: StageCounts,
    grant: LiveImportGrant,
    snapshotId: string,
  ): Promise<CommitStepResult[]> {
    const runId = randomUUID()
    const ctx: StepContext = {
      batchId: batch.id,
      centreId: batch.centreId,
      sourceId: batch.sourceId,
      cutoverAt: batch.cutoverAt,
      manifest: stage.manifest,
      defaultLanguage: batch.centre.defaultLanguage,
      currency: batch.centre.currency,
    }
    // A re-check of a failed batch clears the progress (plan P16), so what is left here is this report's own.
    const previous = batch.progress
    const progress: CommitProgress = previous ? { ...previous, runId } : emptyProgress(runId)
    await this.db.step(batch.centreId, (tx) =>
      tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status: ImportBatchStatus.committing,
          preImportSnapshotId: snapshotId,
          progress: asJson(progress),
          failureCode: null,
        },
      }),
    )
    const results: CommitStepResult[] = []
    let current: { file: string; range: SeqRange | null } | null = null
    try {
      for (const step of IMPORT_STEPS) {
        if ((stage.rows[step.file] ?? 0) === 0) continue
        current = { file: step.file, range: null }
        const written = await this.runStep(step, ctx, progress, grant, (range) => {
          current = { file: step.file, range }
        })
        results.push({ file: step.file, ...written })
      }
      await this.close(batch, ctx, stage, grant, progress)
    } catch (err) {
      if (err instanceof ImportRefusal) throw err
      throw await this.fail(batch.id, batch.centreId, current, err)
    }
    return results
  }

  private async runStep(
    step: ImportStep,
    ctx: StepContext,
    progress: CommitProgress,
    grant: LiveImportGrant,
    onChunk: (range: SeqRange) => void,
  ): Promise<StepCounts> {
    if (progress.done.includes(step.file)) return NOTHING
    const { batchId, centreId } = ctx
    let written = NOTHING
    if (step.prepare) {
      written = await this.db.step(centreId, async (tx) => {
        await this.assertOwnRun(tx, batchId, progress.runId)
        return (await step.prepare?.(tx, ctx)) ?? NOTHING
      })
      progress.counts = { ...progress.counts, [step.file]: addCounts(progress.counts[step.file] ?? NOTHING, written) }
    }
    const bounds = await this.db.step(centreId, async (tx) => {
      const [row] = await tx.$queryRawUnsafe<{ first: number | null; last: number | null }[]>(
        `SELECT min(seq)::int AS first, max(seq)::int AS last FROM ${STAGING} WHERE batch_id = $1::uuid AND file = $2`,
        batchId,
        step.file,
      )
      return row
    })
    const first = bounds?.first ?? 1
    const last = bounds?.last ?? 0
    const start = progress.file === step.file ? progress.afterSeq + 1 : first
    const ranges = step.wholeFile ? chunkRanges(start, last, Math.max(last - start + 1, 1)) : chunkRanges(start, last)
    for (const range of ranges) {
      onChunk(range)
      if (step.filesOf) {
        const files = await this.db.step(
          centreId,
          async (tx) => (await step.filesOf?.(tx, ctx, range.from, range.to)) ?? [],
        )
        await this.pdfs.copy(batchId, files)
      }
      const counts = await this.db.step(centreId, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL synchronous_commit = off`)
        await this.assertOwnRun(tx, batchId, progress.runId)
        const chunk = await step.commit(tx, ctx, range.from, range.to)
        const next = this.advanced(progress, step.file, range.to, chunk)
        await tx.importBatch.update({ where: { id: batchId }, data: { progress: asJson(next) } })
        return { chunk, next }
      })
      progress.file = counts.next.file
      progress.afterSeq = counts.next.afterSeq
      progress.counts = counts.next.counts
      written = addCounts(written, counts.chunk)
    }
    await this.db.step(centreId, async (tx) => {
      await this.assertOwnRun(tx, batchId, progress.runId)
      const done = [...progress.done, step.file]
      await tx.importBatch.update({
        where: { id: batchId },
        data: { progress: asJson({ ...progress, done, file: null, afterSeq: 0 }) },
      })
      await this.audit.record(
        tx,
        { centreId, batchId, actorAccountId: grant.granteeAccountId },
        `commit:${step.file}`,
        { ...(progress.counts[step.file] ?? NOTHING) },
      )
      progress.done = done
      progress.file = null
      progress.afterSeq = 0
    })
    return written
  }

  private advanced(progress: CommitProgress, file: string, afterSeq: number, chunk: StepCounts): CommitProgress {
    return {
      ...progress,
      file,
      afterSeq,
      counts: { ...progress.counts, [file]: addCounts(progress.counts[file] ?? NOTHING, chunk) },
    }
  }

  /** Plan P9: a restarted run takes the id over, so a stale second process stops at its next chunk. Holds the row until commit. */
  private async assertOwnRun(tx: TenantTx, batchId: string, runId: string): Promise<void> {
    const [row] = await tx.$queryRawUnsafe<{ run_id: string | null }[]>(
      `SELECT progress->>'runId' AS run_id FROM import_batch WHERE id = $1::uuid FOR UPDATE`,
      batchId,
    )
    if (row?.run_id !== runId) {
      throw new ImportRefusal('COMMIT_SUPERSEDED', 'A newer commit of this batch took over. This one stops here.')
    }
  }

  /** Design §7.6, §10.2 for re-runs (plan P8), then `committed` and the audit entry with the counts (§8.1). */
  private close(
    batch: LoadedBatch,
    ctx: StepContext,
    stage: StageCounts,
    grant: LiveImportGrant,
    progress: CommitProgress,
  ): Promise<void> {
    const { centreId, id: batchId } = batch
    return this.db.step(centreId, async (tx) => {
      await this.assertOwnRun(tx, batchId, progress.runId)
      const seriesRaised = await closeBatch(tx, ctx)
      const total = Object.values(progress.counts).reduce((sum, part) => addCounts(sum, part), NOTHING)
      await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: ImportBatchStatus.committed,
          committedAt: new Date(),
          failureCode: null,
          counts: { ...batch.counts, stage, commit: progress.counts } as unknown as Prisma.InputJsonObject,
        },
      })
      await this.audit.record(tx, { centreId, batchId, actorAccountId: grant.granteeAccountId }, 'commit', {
        ...total,
        seriesRaised,
      })
    })
  }

  /**
   * Design §8.2: the batch is `failed` with the step and the rows' range, and the operator fixes the cause and runs `commit`
   * again. Only the file, a `seq` range and a SQLSTATE: a Postgres message quotes row values (NFR-11).
   */
  private async fail(
    batchId: string,
    centreId: string,
    current: { file: string; range: SeqRange | null } | null,
    err: unknown,
  ): Promise<ImportRefusal> {
    const where = current
      ? `${current.file}:${current.range ? `${String(current.range.from)}-${String(current.range.to)}` : 'start'}`
      : 'start'
    const failureCode = `CHUNK_FAILED:${where}:${sqlStateOf(err) ?? 'unknown'}`
    await this.db.step(centreId, (tx) =>
      tx.importBatch.update({ where: { id: batchId }, data: { status: ImportBatchStatus.failed, failureCode } }),
    )
    return new ImportRefusal(
      'CHUNK_FAILED',
      `Writing stopped at ${where}. What came before stays. Fix the cause and run commit again, or revert. ${scrubbedError(err).message}`,
    )
  }
}
