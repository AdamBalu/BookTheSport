import { Injectable } from '@nestjs/common'
import { Dirent } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { CentreStatus, ImportSystem, Prisma } from '../../../generated/prisma'
import { TrialAccessPort } from '../../platform/trials/trial-access.port'
import { ImportAudit } from '../audit/import-audit'
import { readInstant } from '../check/instants'
import { ImportDb } from '../db/import-db.service'
import { ImportFileStore, StoredImportFile } from '../files/import-file.store'
import { csvFileName, FORMAT_FILES } from '../format/format'
import { FormatFile, RowProblem } from '../format/format.types'
import { Manifest, validateManifest } from '../format/manifest'
import { validateFileSet, validateHeader } from '../format/validate-row'
import { ImportGrantService, LiveImportGrant } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { BatchCounts, StageCounts } from './batch-counts'
import { readCsvRecords, StagingWriter } from './staging-writer'

const MANIFEST_FILE = 'manifest.json'
const PDF_FOLDER = 'billing_pdfs'
const BOM = '\uFEFF'
/**
 * Design §8.5, review M4: `active` is also what a new centre is, and only a centre nobody has used may close without notice. These
 * are the traces of use, over a centre's id, `$1`. Passes, credit and vouchers come with a customer or an order.
 */
const IN_USE = `(EXISTS (SELECT 1 FROM customer_profile WHERE centre_id = $1::uuid)
  OR EXISTS (SELECT 1 FROM booking WHERE centre_id = $1::uuid)
  OR EXISTS (SELECT 1 FROM sales_order WHERE centre_id = $1::uuid)
  OR EXISTS (SELECT 1 FROM ledger_entry WHERE centre_id = $1::uuid)
  OR EXISTS (SELECT 1 FROM import_batch WHERE centre_id = $1::uuid AND went_live_at IS NOT NULL))`

interface StageInput {
  centreSlug: string
  sourceLabel: string
  grantId: string
  dir: string
}

interface StageResult {
  batchId: string
  /** Rows per file, by the format's file name. */
  counts: Record<string, number>
  /** An `active` centre nobody has used moved to `prelive` (design §8.5). */
  movedToPrelive: boolean
  /** The status the centre has now. */
  centreStatus: CentreStatus
}

/** A folder that passed: what will be written, nothing written yet. */
interface CheckedFolder {
  manifest: Manifest
  cutoverAt: Date
  csvs: { file: FormatFile; name: string; path: string }[]
  /** Stored as they are: `manifest.json` and the PDFs. */
  others: { name: string; path: string }[]
}

const refused = (code: string, lines: readonly string[]): ImportRefusal => new ImportRefusal(code, lines.join(' '))

/** A column's name only when it is ours: a header that isn't one can be a row of someone's data. */
const headerLine = (name: string, header: readonly string[], problem: RowProblem): string => {
  if (problem.code === 'COLUMN_MISSING') return `${name}: ${problem.code} ${String(problem.column)}.`
  const at = header.findIndex((column) => column.replace(BOM, '').trim() === problem.column)
  return `${name}: ${problem.code} in column ${String(at + 1)}.`
}

/**
 * Data migration design §5.2, §8.5, plan P4, P12: `stage`. Refuses the whole folder before it writes a thing, so a bad file
 * leaves nothing; then the batch, the encrypted files and the staged rows. A `stage` that fails half way takes its own batch
 * away again. Nothing here reads a row's meaning (that is `check`) and no live table changes, beyond a new centre's status.
 */
@Injectable()
export class StageService {
  constructor(
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
    private readonly files: ImportFileStore,
    private readonly writer: StagingWriter,
    private readonly trials: TrialAccessPort,
  ) {}

  async run(input: StageInput): Promise<StageResult> {
    const centre = await this.db.platform((tx) =>
      tx.centre.findFirst({
        where: { slug: input.centreSlug, deletedAt: null },
        select: { id: true, slug: true, timezone: true, kind: true },
      }),
    )
    if (!centre) throw new ImportRefusal('CENTRE_NOT_FOUND', 'No centre has this slug.')
    // Trial design §6 S1: a trial takes no import, so nothing of a real centre's people ever lands in one.
    if (this.trials.isTrial(centre)) throw new ImportRefusal('TRIAL_RESTRICTED', 'A trial centre takes no import.')
    const grant = await this.db.step(centre.id, (tx) => this.grants.assertLive(tx, centre.id, input.grantId))
    await this.assertNotOpen(centre.id)
    const folder = await this.checkFolder(input.dir, centre.timezone)
    // Review L1: a mistyped label would make a new source, and someone erased with no e-mail would come back under it.
    if (folder.manifest.sourceLabel !== input.sourceLabel) {
      throw new ImportRefusal(
        'SOURCE_MISMATCH',
        'The manifest names another source than --source. Use the same label, the one this old system has always had here.',
      )
    }
    const batchId = await this.createBatch(centre.id, input.sourceLabel, grant, folder.cutoverAt)
    try {
      const scope = { centreId: centre.id, slug: centre.slug, batchId }
      const stored: StoredImportFile[] = []
      for (const { name, path } of [...folder.csvs, ...folder.others]) {
        stored.push(await this.files.put(scope, name, path))
      }
      const rows: Record<string, number> = {}
      for (const { file, name, path } of folder.csvs) {
        rows[file.file] = await this.writer.load({ batchId, centreId: centre.id }, file, name, path)
      }
      return await this.finish(centre.id, batchId, grant.grantId, { manifest: folder.manifest, files: stored, rows })
    } catch (err) {
      await this.discard(batchId)
      throw err
    }
  }

  /** Before anything is written. A forward fix (design §8.2) suspends first, and a suspended centre comes through here. */
  private async assertNotOpen(centreId: string): Promise<void> {
    const [row] = await this.db.platform((tx) =>
      tx.$queryRawUnsafe<{ open: boolean }[]>(
        `SELECT ${IN_USE} AS open FROM centre WHERE id = $1::uuid AND status = 'active'::centre_status`,
        centreId,
      ),
    )
    if (row?.open) {
      throw new ImportRefusal(
        'CENTRE_OPEN',
        'This centre is active and has customers or bookings. Stage would close it to them. For a forward fix, suspend it first, with the new grant already approved.',
      )
    }
  }

  /** Design §3.1: everything that can be known of a folder without writing. A stream of each CSV, so any size fits. */
  private async checkFolder(dir: string, timezone: string): Promise<CheckedFolder> {
    const entries = await this.entriesOf(dir)
    const setProblems = validateFileSet(entries.map((entry) => entry.name))
    if (setProblems.length > 0) {
      throw refused(
        'FILE_SET_REFUSED',
        setProblems.map((problem) => `${problem.code}: ${String(problem.column)}.`),
      )
    }
    const others = [{ name: MANIFEST_FILE, path: join(dir, MANIFEST_FILE) }]
    for (const entry of entries) {
      if (entry.name === PDF_FOLDER) others.push(...(await this.pdfsOf(join(dir, PDF_FOLDER))))
      else if (!entry.isFile()) throw refused('FILE_SET_REFUSED', [`FILE_NOT_PLAIN: ${entry.name}.`])
    }
    const { manifest, cutoverAt } = await this.readManifest(dir, timezone)
    const names = new Set(entries.map((entry) => entry.name))
    const csvs = FORMAT_FILES.filter((file) => names.has(csvFileName(file.file))).map((file) => ({
      file,
      name: csvFileName(file.file),
      path: join(dir, csvFileName(file.file)),
    }))
    const lines: string[] = []
    for (const { file, name, path } of csvs) lines.push(...(await this.checkCsv(file, name, path)))
    if (lines.length > 0) throw refused('CSV_REFUSED', lines)
    return { manifest, cutoverAt, csvs, others }
  }

  private async entriesOf(dir: string): Promise<Dirent[]> {
    try {
      return await readdir(dir, { withFileTypes: true })
    } catch {
      throw new ImportRefusal('FOLDER_UNREADABLE', 'The folder given with --dir cannot be read.')
    }
  }

  /** A plain file only: a symbolic link could lead outside the folder, and nothing nests here. */
  private async pdfsOf(dir: string): Promise<{ name: string; path: string }[]> {
    const entries = await this.entriesOf(dir)
    return entries.map((entry) => {
      if (!entry.isFile()) throw refused('FILE_SET_REFUSED', [`FILE_NOT_PLAIN: ${PDF_FOLDER}/${entry.name}.`])
      return { name: `${PDF_FOLDER}/${entry.name}`, path: join(dir, entry.name) }
    })
  }

  private async readManifest(dir: string, timezone: string): Promise<{ manifest: Manifest; cutoverAt: Date }> {
    let json: unknown
    try {
      json = JSON.parse((await readFile(join(dir, MANIFEST_FILE), 'utf8')).replace(BOM, ''))
    } catch {
      throw new ImportRefusal('MANIFEST_UNREADABLE', `${MANIFEST_FILE} is not valid JSON.`)
    }
    const { manifest, problems } = validateManifest(json)
    if (!manifest) {
      throw refused(
        'MANIFEST_REFUSED',
        problems.map((problem) => `${problem.code}${problem.column ? `: ${problem.column}` : ''}.`),
      )
    }
    const { instant } = readInstant(manifest.cutoverAt, timezone)
    if (!instant) throw refused('MANIFEST_REFUSED', ['LOCAL_TIME_MISSING: cutoverAt.'])
    return { manifest, cutoverAt: instant }
  }

  /** The whole file, not only its header: a row of the wrong width or a broken quote is found here, not half way through. */
  private async checkCsv(file: FormatFile, name: string, path: string): Promise<string[]> {
    let header: string[] | null = null
    for await (const cells of readCsvRecords(name, path)) {
      if (!header) {
        header = cells
        const problems = validateHeader(file, header)
        if (problems.length > 0) return problems.map((problem) => headerLine(name, cells, problem))
      }
    }
    return header ? [] : [`${name}: COLUMN_MISSING, the file is empty.`]
  }

  private createBatch(centreId: string, label: string, grant: LiveImportGrant, cutoverAt: Date): Promise<string> {
    return this.db.platform(async (tx) => {
      const source =
        (await tx.importSource.findUnique({
          where: { centreId_label: { centreId, label } },
          select: { id: true, archivedAt: true },
        })) ??
        (await tx.importSource.create({
          data: { centreId, label, system: ImportSystem.csv },
          select: { id: true, archivedAt: true },
        }))
      // Archiving deleted the tombstones (design §10.3): a new load under it could bring back someone erased here.
      if (source.archivedAt) {
        throw new ImportRefusal('SOURCE_ARCHIVED', 'This source was archived. It takes no new batch.')
      }
      const batch = await tx.importBatch.create({
        data: {
          centreId,
          sourceId: source.id,
          supportGrantId: grant.grantId,
          startedByAccountId: grant.granteeAccountId,
          cutoverAt,
        },
        select: { id: true },
      })
      return batch.id
    })
  }

  /**
   * Counts on the batch are what says `stage` finished: `check` refuses a batch without them. The grant is read again,
   * because it may have ended during a long load.
   */
  private finish(centreId: string, batchId: string, grantId: string, stage: StageCounts): Promise<StageResult> {
    return this.db.platform(async (tx) => {
      const { granteeAccountId } = await this.grants.assertLive(tx, centreId, grantId)
      const counts: BatchCounts = { stage }
      await tx.importBatch.update({
        where: { id: batchId },
        data: { counts: counts as unknown as Prisma.InputJsonObject },
      })
      const actor = { centreId, batchId, actorAccountId: granteeAccountId }
      await this.audit.recordCreated(tx, actor, 'stage', stage.rows)
      // One statement, so a first customer cannot slip between `assertNotOpen` and the change. `commit` refuses an active centre.
      const moved = await tx.$executeRawUnsafe(
        `UPDATE centre SET status = 'prelive'::centre_status, updated_at = now()
         WHERE id = $1::uuid AND status = 'active'::centre_status AND NOT ${IN_USE}`,
        centreId,
      )
      if (moved > 0) await this.audit.recordCentreStatus(tx, actor, CentreStatus.active, CentreStatus.prelive)
      const { status } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { status: true } })
      return { batchId, counts: stage.rows, movedToPrelive: moved > 0, centreStatus: status }
    }, 'long')
  }

  private async discard(batchId: string): Promise<void> {
    await this.files.deleteBatch(batchId)
    await this.db.platform(async (tx) => {
      await tx.$executeRaw`DELETE FROM import_staging."row" WHERE batch_id = ${batchId}::uuid`
      await tx.importBatch.delete({ where: { id: batchId } })
    }, 'long')
  }
}
