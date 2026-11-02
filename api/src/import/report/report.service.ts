import { Injectable } from '@nestjs/common'
import { Workbook } from 'exceljs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { DocumentKind, DocumentSensitivity } from '../../../generated/prisma'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { ImportDb, TenantTx } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'
import { ReportLanguage } from './messages'
import { buildSheets, reconciliationSheet, ReportModel, VerifyLine } from './sheets'

const CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** Design §12: a `Document` is immutable, so its date is fixed at creation. */
const RETAIN_DAYS = 120
const DAY_MS = 86_400_000

/** A written report, not yet recorded: its row and the batch's link go in the caller's transaction. */
export interface WrittenReport {
  documentId: string
  storageKey: string
  byteSize: number
  fileSha256: string
  /** Of the cells, not the file: the same check gives the same value (design §17.2 "report sha stable"). */
  reportSha256: string
  path: string
}

/**
 * Data migration design §6: the report as an XLSX of string cells, in the working directory and as a `Document`. A value
 * starting with `=` stays text, because no cell is ever a formula object. It holds no person's value, so neither copy
 * needs more care than any internal file.
 */
@Injectable()
export class ReportService {
  constructor(
    private readonly bytes: DocumentBytes,
    private readonly db: ImportDb,
  ) {}

  async write(input: {
    centreId: string
    batchId: string
    language: ReportLanguage
    model: ReportModel
    outDir: string
  }): Promise<WrittenReport> {
    const sheets = buildSheets(input.model, input.language)
    const workbook = new Workbook()
    for (const sheet of sheets) {
      const worksheet = workbook.addWorksheet(sheet.name)
      for (const row of sheet.rows) worksheet.addRow(row)
    }
    const reportSha256 = createHash('sha256').update(JSON.stringify(sheets)).digest('hex')
    return { ...(await this.store(workbook, input)), reportSha256 }
  }

  /**
   * Design §8.4: `verify` writes the report's last sheet into a new version, leaving every sheet `check` wrote as it was. So
   * the batch keeps its `reportSha256`, which `commit` compares, and a repeated `verify` replaces only this sheet.
   */
  async appendReconciliation(input: {
    centreId: string
    batchId: string
    language: ReportLanguage
    lines: readonly VerifyLine[]
    previousStorageKey: string | null
    outDir: string
  }): Promise<Omit<WrittenReport, 'reportSha256'>> {
    const workbook = new Workbook()
    if (input.previousStorageKey) await workbook.xlsx.load((await this.bytes.read(input.previousStorageKey)) as never)
    const sheet = reconciliationSheet(input.lines, input.language)
    const earlier = workbook.getWorksheet(sheet.name)
    if (earlier) workbook.removeWorksheet(earlier.id)
    const worksheet = workbook.addWorksheet(sheet.name)
    for (const row of sheet.rows) worksheet.addRow(row)
    return this.store(workbook, input)
  }

  private async store(
    workbook: Workbook,
    input: { centreId: string; batchId: string; outDir: string },
  ): Promise<Omit<WrittenReport, 'reportSha256'>> {
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer())
    const documentId = randomUUID()
    const storageKey = `${input.centreId}/${documentId}.xlsx`
    const path = join(resolve(input.outDir), `import-report-${input.batchId}.xlsx`)
    try {
      await mkdir(resolve(input.outDir), { recursive: true })
      await writeFile(path, bytes, { mode: 0o600 })
    } catch {
      throw new ImportRefusal('REPORT_NOT_WRITTEN', 'The report could not be written to the working directory.')
    }
    await this.bytes.write(storageKey, bytes)
    return {
      documentId,
      storageKey,
      byteSize: bytes.length,
      fileSha256: createHash('sha256').update(bytes).digest('hex'),
      path,
    }
  }

  /** The `Document` row, in the transaction that links it to the batch. */
  async record(tx: TenantTx, centreId: string, report: Omit<WrittenReport, 'reportSha256'>, now: Date): Promise<void> {
    await tx.document.create({
      data: {
        id: report.documentId,
        centreId,
        kind: DocumentKind.import_report,
        sensitivity: DocumentSensitivity.internal,
        storageKey: report.storageKey,
        retainUntil: new Date(now.getTime() + RETAIN_DAYS * DAY_MS),
        contentType: CONTENT_TYPE,
        byteSize: report.byteSize,
        sha256: report.fileSha256,
      },
    })
  }

  /** One report per batch: an `internal` document is in no sweep (plan M19), and the purge knows only the latest. */
  async removeReplaced(centreId: string, documentId: string | null): Promise<void> {
    if (!documentId) return
    const storageKey = await this.db.platform(async (tx) => {
      const old = await tx.document.findFirst({
        where: { id: documentId, centreId },
        select: { storageKey: true },
      })
      if (old) await tx.document.delete({ where: { id: documentId } })
      return old?.storageKey ?? null
    })
    if (storageKey) await this.discardBytes(storageKey)
  }

  /** A file with no row, or a report a newer check replaced. A missing file is not an error. */
  discardBytes(storageKey: string): Promise<void> {
    return this.bytes.delete(storageKey)
  }
}
