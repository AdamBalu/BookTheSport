import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'

import { ImportBatchStatus, ImportEntityType, Prisma } from '../../../generated/prisma'
import { todayIn } from '../../catalogue/availability/local-time'
import { AppConfigService } from '../../config/app-config.service'
import { readCatalog } from '../../platform/snapshots/catalog'
import { localYearOf } from '../../sales/billing/default-number-series'
import {
  CentreModuleColumns,
  CentreModuleEnum,
  MODULE_COLUMNS_SELECT,
  moduleSetOf,
  modulesOffOf,
} from '../../tenancy/centre-modules'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb, TenantTx } from '../db/import-db.service'
import { FORMAT_FILES } from '../format/format'
import { FormatFile, ImportCurrency } from '../format/format.types'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { ReportLanguage } from '../report/messages'
import { ReportService, WrittenReport } from '../report/report.service'
import { ReportModel } from '../report/sheets'
import { BatchCounts, CheckCounts, StageCounts } from '../stage/batch-counts'
import { tombstoneHash } from '../tombstones/tombstone-hash'
import { checkSummary } from './check-summary.sql'
import { BatchProblem, CheckProblem, LocatedProblem } from './codes'
import {
  analyzeStaging,
  BatchScope,
  ERASED_DOCUMENT_MARK,
  ERASED_EMAIL_LIVE_REF,
  ERASED_EMAIL_MARK,
  ERASED_EMAIL_NEW_ROW,
  ERASED_EMAIL_PENDING,
  findBookingOverlaps,
  findRepeatedIds,
  findRepeatedNumbers,
  findUnknownReferences,
  followTombstones,
  groupEmails,
  markSkips,
  resolveMembershipOverlaps,
  scrubErased,
  settleErasedEmails,
  spreadSkips,
  STAGING,
  unifyRepeatedIds,
} from './cross-row.sql'
import { findStrayNumbers } from './document-numbers'
import { applyModuleRules } from './module-rules'
import { planPass } from './plan-pass'
import { findInvalidPriceLists } from './price-list-rules'
import { checkRow, RowContext, RowResult } from './row-pass'

/** Rows per transaction of the row pass, as `stage` wrote them. */
const CHUNK_ROWS = 2_000
/** On a raw row whose e-mail `check` removed: the checksum the row had with it. */
const KEPT_CHECKSUM = '_checksum'
/** Plan P16: what a `check` may start from. A batch being written, or written, is not one. */
const CHECKABLE: readonly ImportBatchStatus[] = [
  ImportBatchStatus.staged,
  ImportBatchStatus.dry_run_reported,
  ImportBatchStatus.failed,
  ImportBatchStatus.reverted,
]

interface CheckInput {
  batchId: string
  /** `--grant`: continue on a new grant (plan, I8's note). Without it, the one the batch holds. */
  grantId?: string
  outDir: string
}

interface CheckResult {
  reportSha8: string
  skipCount: number
  blockerCount: number
  warningCount: number
  reportPath: string
}

/** Who a tombstone found among a chunk of customers, by `seq`. */
interface ErasedRows {
  /** By their id under this source: this is the person. */
  byId: ReadonlySet<number>
  /** By the e-mail alone, under an id we don't know: `settleErasedEmails` decides. */
  newRows: ReadonlySet<number>
  /** By the e-mail alone, under an id with a live ref: someone else, who loads without it. */
  liveRefs: ReadonlySet<number>
}

const NOBODY: ErasedRows = { byId: new Set(), newRows: new Set(), liveRefs: new Set() }

interface LoadedBatch {
  id: string
  centreId: string
  sourceId: string
  status: ImportBatchStatus
  supportGrantId: string
  cutoverAt: Date
  purgedAt: Date | null
  reportDocumentId: string | null
  counts: BatchCounts
  source: { archivedAt: Date | null }
  centre: { timezone: string; currency: ImportCurrency; defaultLanguage: ReportLanguage } & CentreModuleColumns
}

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

/**
 * Data migration design §5.2, §6, plan P13, P16: `check`. Row rules in TypeScript, cross-row rules in SQL, then the plan
 * against refs, tombstones and live rows. It writes staging, the report and the batch, and only reads every live table.
 */
@Injectable()
export class CheckService {
  constructor(
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly reports: ReportService,
    private readonly config: AppConfigService,
  ) {}

  async run(input: CheckInput): Promise<CheckResult> {
    const batch = await this.loadBatch(input.batchId)
    const stage = this.assertCheckable(batch)
    const { centreId } = batch
    // Read once, here: the report says what this set means, and `commit` compares with this set (centre modules design §12).
    const modulesOff = modulesOffOf(moduleSetOf(batch.centre))
    const grant = await this.db.step(centreId, (tx) =>
      this.grants.assertForBatch(tx, this.audit, batch, input.grantId ?? null),
    )
    const scope: BatchScope = { batchId: batch.id, centreId, sourceId: batch.sourceId }
    const stagedFiles = FORMAT_FILES.filter((file) => (stage.rows[file.file] ?? 0) > 0)

    await this.db.step(centreId, (tx) => this.reset(tx, batch.id))
    const tombstoned = await this.rowPass(batch, stagedFiles)
    await this.db.step(centreId, analyzeStaging)
    await this.db.step(centreId, async (tx) => {
      await settleErasedEmails(tx, batch.id)
      await followTombstones(tx, batch.id)
      await scrubErased(tx, batch.id)
      for (const file of stagedFiles.filter((candidate) => !candidate.idRepeats)) {
        await findRepeatedIds(tx, batch.id, file)
      }
      for (const file of stagedFiles.filter((candidate) => candidate.idRepeats)) {
        await unifyRepeatedIds(tx, batch.id, file)
      }
      await groupEmails(tx, batch.id)
      await findRepeatedNumbers(tx, batch.id)
      await resolveMembershipOverlaps(tx, batch.id)
      await findBookingOverlaps(tx, batch.id)
      await findInvalidPriceLists(tx, batch.id, batch.centre.currency)
      for (const file of stagedFiles.filter((candidate) => candidate.idRepeats && candidate.importClass === 'S')) {
        await spreadSkips(tx, batch.id, file)
      }
    })
    await this.db.step(centreId, async (tx) => {
      for (const file of stagedFiles) {
        await markSkips(tx, batch.id, file)
        for (const column of file.columns) {
          const target = column.type.kind === 'ref' ? column.type.file : null
          const targetFile = FORMAT_FILES.find((candidate) => candidate.file === target)
          if (targetFile) await findUnknownReferences(tx, scope, file, column.name, targetFile)
        }
        await markSkips(tx, batch.id, file)
      }
    })
    const deleted = await this.db.step(centreId, (tx) =>
      planPass(tx, scope, {
        fullExport: stage.manifest.fullExport,
        stagedFiles: stagedFiles.map((file) => file.file),
        cutoverAt: batch.cutoverAt,
      }),
    )
    const { timezone } = batch.centre
    await this.db.step(centreId, (tx) =>
      findStrayNumbers(tx, batch.id, { timezone, cutoverYear: localYearOf(batch.cutoverAt, timezone) }),
    )
    await this.db.step(centreId, (tx) =>
      applyModuleRules(tx, batch.id, modulesOff, todayIn(batch.centre.timezone, batch.cutoverAt)),
    )
    // `commit` reads these plans too.
    await this.db.step(centreId, analyzeStaging)
    const batchProblems = [
      ...deleted,
      ...(await this.db.step(centreId, (tx) => this.batchProblems(tx, batch, stage, stagedFiles))),
    ]
    const fingerprint = await this.db.platform(async (tx) => (await readCatalog(tx)).schemaFingerprint, 'long')
    const model = await this.db.step(centreId, (tx) =>
      checkSummary(tx, {
        batchId: batch.id,
        centreId,
        files: stagedFiles,
        batchProblems,
        manifest: stage.manifest,
        erasedCount: tombstoned,
        currency: batch.centre.currency,
        timezone: batch.centre.timezone,
        cutoverAt: batch.cutoverAt,
      }),
    )
    return this.finish(batch, grant.grantId, model, { fingerprint, modulesOff }, input.outDir, stage)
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
          purgedAt: true,
          reportDocumentId: true,
          counts: true,
          source: { select: { archivedAt: true } },
          centre: { select: { timezone: true, currency: true, defaultLanguage: true, ...MODULE_COLUMNS_SELECT } },
        },
      }),
    )
    if (!row) throw batchNotFound()
    return { ...row, counts: row.counts as unknown as BatchCounts }
  }

  private assertCheckable(batch: LoadedBatch): StageCounts {
    if (batch.purgedAt) throw new ImportRefusal('BATCH_PURGED', 'This batch was purged. Run stage again.')
    // Archiving deleted the tombstones (design §10.3): this check could no longer see who was erased.
    if (batch.source.archivedAt)
      throw new ImportRefusal('SOURCE_ARCHIVED', 'This source was archived. It takes no more.')
    if (!CHECKABLE.includes(batch.status)) {
      throw new ImportRefusal('BATCH_NOT_CHECKABLE', `A batch that is ${batch.status} cannot be checked.`)
    }
    const { stage } = batch.counts
    if (!stage) throw new ImportRefusal('BATCH_INCOMPLETE', 'This batch never finished its stage. Run stage again.')
    return stage
  }

  /** A row's old answer is gone, and a target an earlier plan adopted is no longer assumed. */
  private reset(tx: TenantTx, batchId: string): Promise<number> {
    return tx.$executeRawUnsafe(
      `UPDATE ${STAGING} SET normalized = NULL, problems = NULL, checksum = NULL, plan = NULL,
         target_id = CASE WHEN plan IN ('adopt', 'update', 'unchanged') THEN gen_random_uuid() ELSE target_id END
       WHERE batch_id = $1::uuid`,
      batchId,
    )
  }

  /** Answers how many people were found erased here: by id, since an e-mail alone doesn't say it is them. */
  private async rowPass(batch: LoadedBatch, files: readonly FormatFile[]): Promise<number> {
    const ctx: RowContext = {
      currency: batch.centre.currency,
      timezone: batch.centre.timezone,
      cutoverAt: batch.cutoverAt,
      files: new Map((batch.counts.stage?.files ?? []).map((stored) => [stored.name, stored])),
      voucherPepper: this.config.voucherCodePepper,
    }
    let tombstoned = 0
    for (const file of files) {
      let afterSeq = 0
      for (;;) {
        const seen = await this.db.step(batch.centreId, async (tx) => {
          const rows = await tx.$queryRawUnsafe<
            { seq: number; external_id: string | null; raw: Record<string, string> }[]
          >(
            `SELECT seq, external_id, raw FROM ${STAGING}
             WHERE batch_id = $1::uuid AND file = $2 AND seq > $3 ORDER BY seq LIMIT ${String(CHUNK_ROWS)}`,
            batch.id,
            file.file,
            afterSeq,
          )
          const results = rows.map((row) => ({ ...row, result: checkRow(file, row.raw, ctx) }))
          const erased = file.file === 'customers' ? await this.erasedRows(tx, batch, results) : NOBODY
          await this.writeRows(tx, batch.id, file, results, erased)
          tombstoned += erased.byId.size
          return rows.at(-1)?.seq ?? null
        })
        if (seen === null) break
        afterSeq = seen
      }
    }
    return tombstoned
  }

  /**
   * Plan P13: ids against this source, the e-mail against every source of the centre not yet archived. Review H2: a hit on the
   * e-mail alone isn't this person when the id has a live ref here, because erasing someone took away their own refs. Those two
   * are someone else who shared a mailbox.
   */
  private async erasedRows(
    tx: TenantTx,
    batch: LoadedBatch,
    rows: readonly { seq: number; external_id: string | null; raw: Record<string, string>; result: RowResult }[],
  ): Promise<ErasedRows> {
    const sources = await tx.importSource.findMany({
      where: { centreId: batch.centreId, archivedAt: null },
      select: { id: true },
    })
    const key = this.config.importTombstoneKey
    const hashes = rows.flatMap(({ seq, external_id: id, result }) => {
      const email = result.normalized.email
      return [
        ...(id === null ? [] : [{ seq, byId: true, hash: tombstoneHash(key, batch.centreId, batch.sourceId, id) }]),
        ...(typeof email === 'string'
          ? sources.map((source) => ({
              seq,
              byId: false,
              hash: tombstoneHash(key, batch.centreId, source.id, email),
            }))
          : []),
      ]
    })
    const found = await tx.importTombstone.findMany({
      where: { centreId: batch.centreId, hash: { in: hashes.map(({ hash }) => hash) } },
      select: { hash: true },
    })
    const hits = new Set(found.map((row) => row.hash))
    const byId = new Set(hashes.filter((row) => row.byId && hits.has(row.hash)).map(({ seq }) => seq))
    const byEmail = new Set(hashes.filter((row) => !row.byId && hits.has(row.hash)).map(({ seq }) => seq))
    const open = rows.filter(({ seq }) => !byId.has(seq))
    const refs = await tx.externalRef.findMany({
      where: {
        sourceId: batch.sourceId,
        entityType: ImportEntityType.customer_profile,
        externalId: { in: open.flatMap(({ seq, external_id: id }) => (byEmail.has(seq) && id !== null ? [id] : [])) },
      },
      select: { externalId: true },
    })
    const withRef = new Set(refs.map((ref) => ref.externalId))
    const marked = (mark: string) => open.filter(({ raw }) => raw[ERASED_EMAIL_MARK] === mark).map(({ seq }) => seq)
    const emailHits = open.filter(({ seq }) => byEmail.has(seq))
    const hasRef = ({ external_id: id }: { external_id: string | null }): boolean => id !== null && withRef.has(id)
    return {
      byId,
      newRows: new Set([
        ...marked(ERASED_EMAIL_NEW_ROW),
        ...emailHits.filter((row) => !hasRef(row)).map(({ seq }) => seq),
      ]),
      liveRefs: new Set([...marked(ERASED_EMAIL_LIVE_REF), ...emailHits.filter(hasRef).map(({ seq }) => seq)]),
    }
  }

  private writeRows(
    tx: TenantTx,
    batchId: string,
    file: FormatFile,
    rows: readonly { seq: number; raw: Record<string, string>; result: RowResult }[],
    erased: ErasedRows,
  ): Promise<number> {
    const lines = rows.map(({ seq, raw, result }) => {
      if (erased.byId.has(seq)) {
        return { seq, normalized: {}, problems: null, checksum: null, plan: 'tombstoned', raw: {} }
      }
      if (erased.newRows.has(seq)) {
        const pending = { [ERASED_EMAIL_PENDING]: true }
        return { seq, normalized: pending, problems: null, checksum: null, plan: 'tombstoned', raw: null }
      }
      if (erased.liveRefs.has(seq)) return this.withoutErasedEmail(seq, raw, result)
      if (raw[ERASED_DOCUMENT_MARK]) {
        const { number, issued_at: issuedAt } = result.normalized
        return {
          seq,
          normalized: { number, issued_at: issuedAt },
          problems: null,
          checksum: null,
          plan: 'tombstoned',
          raw: null,
        }
      }
      return {
        seq,
        normalized: result.normalized,
        problems: result.problems.length > 0 ? result.problems : null,
        checksum: result.checksum,
        plan: result.dropped ? 'skip' : null,
        raw: result.raw,
      }
    })
    return tx.$executeRawUnsafe(
      `UPDATE ${STAGING} r
       SET normalized = x.normalized, problems = x.problems, checksum = x.checksum, plan = x.plan, raw = coalesce(x.raw, r.raw)
       FROM jsonb_to_recordset($1::jsonb) AS x(seq int, normalized jsonb, problems jsonb, checksum text, plan text, raw jsonb)
       WHERE r.batch_id = $2::uuid AND r.file = $3 AND r.seq = x.seq`,
      JSON.stringify(lines),
      batchId,
      file.file,
    )
  }

  /**
   * The e-mail goes from the row, here and in staging, and it comes back on nobody. The checksum stays the one with the e-mail, as
   * the ref holds it, so an unchanged row reads unchanged, also on the next check, when the e-mail can no longer be read.
   */
  private withoutErasedEmail(seq: number, raw: Record<string, string>, result: RowResult) {
    const { email: _email, ...normalized } = result.normalized
    const checksum = raw[KEPT_CHECKSUM] ?? result.checksum
    const problem: CheckProblem = { code: 'ERASED_EMAIL_DROPPED', column: 'email', severity: 'warning' }
    return {
      seq,
      normalized,
      problems: [...result.problems, problem],
      checksum,
      plan: result.dropped ? 'skip' : null,
      raw: { ...raw, email: '', [ERASED_EMAIL_MARK]: ERASED_EMAIL_LIVE_REF, [KEPT_CHECKSUM]: checksum },
    }
  }

  /** Design §3.4, §7.7: what belongs to the batch and to no row. */
  private async batchProblems(
    tx: TenantTx,
    batch: LoadedBatch,
    stage: StageCounts,
    files: readonly FormatFile[],
  ): Promise<BatchProblem[]> {
    const problems: BatchProblem[] = files
      .filter((file) => file.status === 'pending')
      .map((file) => ({ code: 'FILE_NOT_LOADABLE_YET', column: null, severity: 'warning', file: file.file, id: null }))
    const staff = await tx.staffMember.findFirst({
      where: { id: stage.manifest.actingStaffMemberId, centreId: batch.centreId, deactivatedAt: null },
      select: { id: true },
    })
    if (!staff) {
      problems.push({
        code: 'ACTING_STAFF_UNKNOWN',
        column: 'actingStaffMemberId',
        severity: 'blocker',
        file: 'manifest',
        id: null,
      })
    }
    return problems
  }

  private async finish(
    batch: LoadedBatch,
    grantId: string,
    model: ReportModel,
    stamp: { fingerprint: string; modulesOff: CentreModuleEnum[] },
    outDir: string,
    stage: StageCounts,
  ): Promise<CheckResult> {
    const { centreId, id: batchId } = batch
    const written = await this.reports.write({
      centreId,
      batchId,
      language: batch.centre.defaultLanguage,
      model,
      outDir,
    })
    const counts = this.countsOf(model, stamp)
    try {
      await this.db.step(centreId, async (tx) => {
        const { granteeAccountId } = await this.grants.assertLive(tx, centreId, grantId)
        await this.reports.record(tx, centreId, written, new Date())
        await tx.importBatch.update({
          where: { id: batchId },
          data: {
            status: ImportBatchStatus.dry_run_reported,
            reportDocumentId: written.documentId,
            reportSha256: written.reportSha256,
            checkedAt: new Date(),
            counts: { stage, check: counts } as unknown as Prisma.InputJsonObject,
            // Plan P16: a re-check starts the next commit from the beginning; its refs make that harmless.
            progress: Prisma.DbNull,
            failureCode: null,
          },
        })
        await this.audit.record(tx, { centreId, batchId, actorAccountId: granteeAccountId }, 'check', {
          blockers: counts.blockerCount,
          skips: counts.skipCount,
          warnings: counts.warningCount,
        })
      })
    } catch (err) {
      await this.reports.discardBytes(written.storageKey)
      throw err
    }
    await this.reports.removeReplaced(centreId, batch.reportDocumentId)
    return this.resultOf(written, counts)
  }

  private resultOf(written: WrittenReport, counts: CheckCounts): CheckResult {
    return {
      reportSha8: written.reportSha256.slice(0, 8),
      skipCount: counts.skipCount,
      blockerCount: counts.blockerCount,
      warningCount: counts.warningCount,
      reportPath: written.path,
    }
  }

  private countsOf(
    model: ReportModel,
    { fingerprint, modulesOff }: { fingerprint: string; modulesOff: CentreModuleEnum[] },
  ): CheckCounts {
    const of = (severity: LocatedProblem['severity']) =>
      model.problems.filter((problem) => problem.severity === severity)
    const rowsOf = (severity: LocatedProblem['severity']) =>
      new Set(of(severity).map((problem) => `${problem.file}:${String(problem.row)}`)).size
    return {
      schemaFingerprint: fingerprint,
      modulesOff,
      entities: model.entities,
      blockerCount: of('blocker').length,
      skipCount: rowsOf('skip'),
      warningCount: of('warning').length,
      erasedCount: model.erasedCount,
    }
  }
}
