import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { ClsService } from 'nestjs-cls'

import { Task } from '../../cron/utils/run-task'
import { scrubbedError } from '../../platform/snapshots/data-job.runner'
import { ImportAudit } from '../audit/import-audit'
import { CheckService } from '../check/check.service'
import { CommitService } from '../commit/commit.service'
import { ImportDb } from '../db/import-db.service'
import { GoliveService } from '../golive/golive.service'
import { PreliveService } from '../golive/prelive.service'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { VerifyLine } from '../report/sheets'
import { RevertService } from '../revert/revert.service'
import { ArchiveSourceService } from '../source/archive-source'
import { StageService } from '../stage/stage.service'
import { VerifyService } from '../verify/verify.service'
import { parseArgs, ParsedCommand, requiredFlag } from './args'

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

/** Plan P12: a status change reaches the api through its 60 s cache. */
const REACHES_THE_SITE = 'The change reaches the public site within a minute.'

const figures = ({ source, skipped, expected, found, difference }: Omit<VerifyLine, 'check' | 'file'>): string =>
  `source ${String(source)}, not moved ${String(skipped)}, expected ${String(expected)}, found ${String(found)}, difference ${String(difference)}`

/** Design §8.4's console table, one line per check and file: a court and a day of its own only when it differs. */
const verifyTable = (lines: readonly VerifyLine[]): string[] => {
  const totals = new Map<string, Omit<VerifyLine, 'check' | 'file'>>()
  const differing: string[] = []
  for (const line of lines) {
    const { check, file, ...numbers } = line
    const key = check === 'counts' || check === 'not_loaded' ? `${check} ${file}` : check
    const sum = totals.get(key)
    totals.set(key, {
      source: (sum?.source ?? 0) + numbers.source,
      skipped: (sum?.skipped ?? 0) + numbers.skipped,
      expected: (sum?.expected ?? 0) + numbers.expected,
      found: (sum?.found ?? 0) + numbers.found,
      difference: (sum?.difference ?? 0) + numbers.difference,
    })
    if (line.difference !== 0 && key === check) differing.push(`  ${check} ${file}: ${figures(numbers)}`)
  }
  return [...[...totals].map(([key, numbers]) => `${key}: ${figures(numbers)}`), ...differing]
}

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
    private readonly verifyService: VerifyService,
    private readonly revertService: RevertService,
    private readonly goliveService: GoliveService,
    private readonly preliveService: PreliveService,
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
    if (parsed.command === 'verify') return this.verify(parsed)
    if (parsed.command === 'revert') return this.revert(parsed)
    if (parsed.command === 'golive') return this.golive(parsed)
    if (parsed.command === 'prelive') return this.prelive(parsed)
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

  /** Design §8.4: figures and source ids only. A difference is an answer too, so the exit says it. */
  private async verify(parsed: ParsedCommand): Promise<void> {
    const { lines, differences, spotCheckIds, reportPath } = await this.verifyService.run({
      batchId: requiredFlag(parsed, 'batch'),
      ...(parsed.flags.grant === undefined ? {} : { grantId: parsed.flags.grant }),
      outDir: parsed.flags.out ?? process.cwd(),
    })
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    for (const line of verifyTable(lines)) out(line)
    out(`Report: ${reportPath}`)
    out(`Differences: ${String(differences)}`)
    out(`Spot check, open these beside the old system: ${spotCheckIds.join(' ')}`)
    if (differences > 0) process.exitCode = 1
  }

  /** Design §8.3. What it did, in counts. */
  private async revert(parsed: ParsedCommand): Promise<void> {
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    out('Asking what would stop this. If nothing does: suspend, wait 65 s for the status to settle, restore.')
    const { snapshotId, sourcesUnarchived } = await this.revertService.run({
      batchId: requiredFlag(parsed, 'batch'),
      ...(parsed.flags.grant === undefined ? {} : { grantId: parsed.flags.grant }),
    })
    out(`Restored snapshot ${snapshotId}. The batch is reverted and the centre is prelive. ${REACHES_THE_SITE}`)
    out('Staging stays: check this batch again and commit it, or stage a corrected export.')
    if (sourcesUnarchived > 0) {
      out(
        `Sources archived after the snapshot are unarchived again: ${String(sourcesUnarchived)}. Run archive-source again.`,
      )
    }
  }

  /** Design §8.6, plan P12. Without `--confirm` the gate runs and nothing changes. */
  private async golive(parsed: ParsedCommand): Promise<void> {
    const { droppedOutbox } = await this.goliveService.run({
      centreSlug: requiredFlag(parsed, 'centre'),
      confirm: parsed.flags.confirm !== undefined,
      dropPending: parsed.flags['drop-pending'] !== undefined,
    })
    const out = (line: string): void => void process.stdout.write(`${line}\n`)
    if (droppedOutbox > 0) out(`Pending messages dropped: ${String(droppedOutbox)}`)
    out(`The centre is active. There is no way back from here: revert refuses. ${REACHES_THE_SITE}`)
  }

  /** Plan P10, for a centre the console suspended while a batch holds it. */
  private async prelive(parsed: ParsedCommand): Promise<void> {
    await this.preliveService.run({ centreSlug: requiredFlag(parsed, 'centre') })
    process.stdout.write(`The centre is prelive. ${REACHES_THE_SITE}\n`)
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
