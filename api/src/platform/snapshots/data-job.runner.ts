import { BeforeApplicationShutdown, HttpStatus, Injectable, OnApplicationBootstrap } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { Prisma, RestoreStatus, SnapshotStatus } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { toCapturableError } from '../../common/exceptions/error-description'
import { CustomLogger } from '../../logging/logger.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { DataJobFailureEnum } from './snapshots.enum'

/**
 * A data job's own steps may run long (design §14, large centres): Prisma's 5 s transaction default would kill a real
 * export or restore. The statement timeout bounds a single runaway statement inside such a step.
 */
export const DATA_JOB_STEP = { maxWait: 30_000, timeout: 15 * 60_000 } as const
export const DATA_JOB_STATEMENT_TIMEOUT = '10min'

/** A data job ended for a known reason: stored as the row's `failureCode`. */
export class DataJobFailure extends Error {
  constructor(
    readonly code: DataJobFailureEnum,
    message: string,
  ) {
    super(message)
  }
}

/** NFR-11: Postgres quotes row values in its error details (`Key (email)=(…) already exists.`). */
const PG_KEY_DETAIL = /Key \(([^)]*)\)=\([^)]*\)/g
const PG_DETAIL_LINE = /DETAIL:[^\n]*/g
const scrub = (text: string) =>
  text.replace(PG_KEY_DETAIL, 'Key ($1)=([redacted])').replace(PG_DETAIL_LINE, 'DETAIL: [redacted]')

/** The error to capture from a data job: Prisma errors described (`toCapturableError`), Postgres details scrubbed. */
export function scrubbedError(err: unknown): Error {
  const capturable = toCapturableError(err)
  const safe = new Error(scrub(capturable.message))
  safe.name = capturable.name
  safe.stack = scrub(capturable.stack ?? '')
  return safe
}

export const dataJobRunning = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.DATA_JOB_RUNNING, 'Another data job is running for this centre.')

/**
 * The in-process runner of snapshot exports and restores (ADR-0034 draft). Only correct with a single replica, like
 * ADR-0012: rows still `running` at boot belong to a process that died and are marked failed (`INTERRUPTED`).
 */
@Injectable()
export class DataJobRunner implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly pending = new Set<Promise<void>>()

  constructor(
    private readonly cls: ClsService,
    private readonly platformDb: PlatformDb,
    private readonly logger: CustomLogger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const finishedAt = new Date()
    const interrupted = { failureCode: DataJobFailureEnum.INTERRUPTED, finishedAt }
    await this.cls.run({ ifNested: 'override' }, () =>
      this.platformDb.run(async (tx) => {
        await tx.centreSnapshot.updateMany({
          where: { status: SnapshotStatus.running },
          data: { ...interrupted, status: SnapshotStatus.failed },
        })
        await tx.centreRestore.updateMany({
          where: { status: RestoreStatus.running },
          data: { ...interrupted, status: RestoreStatus.failed },
        })
      }),
    )
  }

  /** Lets the jobs in flight finish before the clients disconnect (Nest calls this before `onApplicationShutdown`). */
  beforeApplicationShutdown(): Promise<void> {
    return this.idle()
  }

  /**
   * The start step of every data job, before its row is inserted: the per-centre advisory lock, then no running job of
   * either kind. The partial uniques allow one running export *and* one running restore; the lock makes this check and
   * the insert atomic against another start, so the two kinds exclude each other too.
   */
  async claim(tx: PlatformTx, centreId: string): Promise<void> {
    await lockCentreData(tx, centreId)
    const running =
      (await tx.centreSnapshot.count({ where: { centreId, status: SnapshotStatus.running } })) +
      (await tx.centreRestore.count({ where: { centreId, status: RestoreStatus.running } }))
    if (running > 0) throw dataJobRunning()
  }

  /**
   * Runs `work` in the background, in its own empty CLS context: never inside the request's context, whose
   * `PlatformDb` step flag (if the caller is inside a step) would refuse every step of the job as nested.
   */
  start(work: () => Promise<void>): void {
    const job = this.cls
      .run({ ifNested: 'override' }, work)
      .catch((err: unknown) => {
        this.logger.errorWithCapture(
          { message: 'A data job failed outside its own error handling.', code: 'DATA_JOB_UNHANDLED' },
          scrubbedError(err),
        )
      })
      .finally(() => this.pending.delete(job))
    this.pending.add(job)
  }

  /** Resolves once no job is running (also jobs started while waiting). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending])
  }
}

/**
 * For a reactivation (`PlatformCentresService`): 409 `DATA_JOB_RUNNING` while a restore of the centre runs. Takes the
 * data-job lock, so it cannot interleave with a restore's start. The caller holds the centre row `FOR UPDATE` first,
 * the lock order of pass 2 (centre row, then data-job lock).
 */
export async function assertNoRunningRestore(tx: PlatformTx, centreId: string): Promise<void> {
  await lockCentreData(tx, centreId)
  if ((await tx.centreRestore.count({ where: { centreId, status: RestoreStatus.running } })) > 0) {
    throw dataJobRunning()
  }
}

/**
 * Customer-data design §2.8: a centre is never reactivated with resurrected people. A restore writes `counts` in the
 * transaction of its rows, so the last restore that changed the data must have finished, whatever stopped it: a failed
 * re-apply, or the api dying before one. A later restore that failed without changing anything does not count.
 */
export async function assertErasuresReapplied(tx: PlatformTx, centreId: string): Promise<void> {
  const last = await tx.centreRestore.findFirst({
    where: { centreId, counts: { not: Prisma.DbNull } },
    orderBy: { id: 'desc' },
    select: { status: true },
  })
  if (last && last.status !== RestoreStatus.completed) {
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCodeEnum.ERASURE_REAPPLY_FAILED,
      'Run the restore again: erasures made since the snapshot were not applied.',
    )
  }
}

/** `pg_advisory_xact_lock` on `centre-data:<id>`: held until the step's transaction ends. */
export async function lockCentreData(tx: PlatformTx, centreId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`centre-data:${centreId}`}, 0))`
}
