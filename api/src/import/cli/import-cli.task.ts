import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { ClsService } from 'nestjs-cls'

import { Task } from '../../cron/utils/run-task'
import { scrubbedError } from '../../platform/snapshots/data-job.runner'
import { ImportAudit } from '../audit/import-audit'
import { CheckService } from '../check/check.service'
import { CommitService } from '../commit/commit.service'
import { ImportDb } from '../db/import-db.service'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { ArchiveSourceService } from '../source/archive-source'
import { StageService } from '../stage/stage.service'
import { parseArgs, ParsedCommand, requiredFlag } from './args'

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

/**
 * The database commands (data migration design §2.1). A refusal is an answer, on stderr with a non-zero exit; anything else
 * is a failure `runTask` logs, scrubbed first because a Postgres error quotes row values (NFR-11).
 */
@Injectable()
export class ImportCliTask implements Task {
  constructor(
    private readonly cls: ClsService,
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly stageService: StageService,
    private readonly checkService: CheckService,
    private readonly commitService: CommitService,
    private readonly archiveSource: ArchiveSourceService,
  ) {}

  async run(): Promise<void> {
    const parsed = parseArgs(process.argv.slice(2))
    try {
      await this.cls.run(() => this.execute(parsed))
    } catch (err: unknown) {
      if (!(err instanceof ImportRefusal)) throw scrubbedError(err)
      process.stderr.write(`${parsed.command} refused. ${err.code}: ${err.message}\n`)
      process.exitCode = 1
    }
  }

  execute(parsed: ParsedCommand): Promise<void> {
    if (parsed.command === 'grant-check') return this.grantCheck(requiredFlag(parsed, 'batch'))
    if (parsed.command === 'stage') return this.stage(parsed)
    if (parsed.command === 'check') return this.check(parsed)
    if (parsed.command === 'commit') return this.commit(parsed)
    if (parsed.command === 'archive-source') return this.archive(parsed)
    throw new Error(`${parsed.command} does not run on the database.`)
  }

  /** Counts and ids only (design §6). Plan P12: a status change reaches the api through its 60 s cache. */
  private async stage(parsed: ParsedCommand): Promise<void> {
    const { batchId, counts, movedToPrelive, centreStatus } = await this.stageService.run({
      centreSlug: requiredFlag(parsed, 'centre'),
      sourceLabel: requiredFlag(parsed, 'source'),
      grantId: requiredFlag(parsed, 'grant'),
      dir: requiredFlag(parsed, 'dir'),
    })
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    out(`Batch ${batchId}`)
    for (const [file, rows] of Object.entries(counts)) out(`${file}: ${String(rows)} rows`)
    if (movedToPrelive) out('The centre is now prelive. The change reaches the public site within a minute.')
    else out(`The centre stays ${centreStatus}.`)
  }

  /** Counts, the report's hash and its path only (design §6). */
  private async check(parsed: ParsedCommand): Promise<void> {
    const { reportSha8, skipCount, blockerCount, warningCount, reportPath } = await this.checkService.run({
      batchId: requiredFlag(parsed, 'batch'),
      ...(parsed.flags.grant === undefined ? {} : { grantId: parsed.flags.grant }),
      outDir: parsed.flags.out ?? process.cwd(),
    })
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    out(`Report ${reportSha8}: ${reportPath}`)
    out(`Blockers: ${String(blockerCount)}`)
    out(`Skips to accept: ${String(skipCount)}`)
    out(`Warnings: ${String(warningCount)}`)
  }

  /** Design §8.1. What this run really wrote, per file: counts and ids only. A run with nothing to do prints all zero. */
  private async commit(parsed: ParsedCommand): Promise<void> {
    const acceptSkips = requiredFlag(parsed, 'accept-skips')
    if (!/^\d+$/.test(acceptSkips)) {
      throw new ImportRefusal(
        'SKIPS_NOT_ACCEPTED',
        'Give --accept-skips the number of rows the report says will not move.',
      )
    }
    const result = await this.commitService.run({
      batchId: requiredFlag(parsed, 'batch'),
      reportSha8: requiredFlag(parsed, 'report'),
      acceptSkips: Number(acceptSkips),
      ...(parsed.flags.grant === undefined ? {} : { grantId: parsed.flags.grant }),
    })
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    if (result.alreadyCommitted) out('This batch is already committed. Nothing ran.')
    else if (result.resumed) out('Resumed on the snapshot this batch already has.')
    out(`Snapshot ${String(result.snapshotId)}`)
    for (const { file, inserted, updated, refs } of result.steps) {
      out(`${file}: inserted ${String(inserted)}, updated ${String(updated)}, refs ${String(refs)}`)
    }
    const total = result.steps.reduce((sum, step) => sum + step.inserted + step.updated + step.refs, 0)
    out(`Written in this run: ${String(total)}`)
  }

  /** Design §10.3. A count only. */
  private async archive(parsed: ParsedCommand): Promise<void> {
    const tombstones = await this.archiveSource.run({
      centreSlug: requiredFlag(parsed, 'centre'),
      sourceLabel: requiredFlag(parsed, 'source'),
    })
    process.stdout.write(`Source archived. Tombstones removed: ${String(tombstones)}\n`)
  }

  /**
   * Changes no data: the gate every data command passes through, on its own. It proves the grant and the role on a real
   * database, and leaves the same audit entry a command leaves.
   */
  private async grantCheck(batchId: string): Promise<void> {
    if (!isUUID(batchId)) throw batchNotFound()
    const batch = await this.db.platform((tx) =>
      tx.importBatch.findUnique({ where: { id: batchId }, select: { centreId: true, supportGrantId: true } }),
    )
    if (!batch) throw batchNotFound()
    const { centreId, supportGrantId } = batch
    await this.db.step(centreId, async (tx) => {
      const { granteeAccountId } = await this.grants.assertLive(tx, centreId, supportGrantId)
      await this.audit.record(tx, { centreId, batchId, actorAccountId: granteeAccountId }, 'grant_check', {})
    })
    process.stdout.write('The grant is live.\n')
  }
}
