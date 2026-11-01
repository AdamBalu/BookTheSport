import { Injectable } from '@nestjs/common'
import { Workbook } from 'exceljs'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { DocumentKind, DocumentSensitivity } from '../../../generated/prisma'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { TenantTx } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'
import { ReportLanguage } from './messages'
import { buildSheets, ReportModel } from './sheets'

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
  constructor(private readonly bytes: DocumentBytes) {}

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
      reportSha256: createHash('sha256').update(JSON.stringify(sheets)).digest('hex'),
      path,
    }
  }

  /** The `Document` row, in the transaction that links it to the batch. */
  async record(tx: TenantTx, centreId: string, report: WrittenReport, now: Date): Promise<void> {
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

  /** A file with no row, or a report a newer check replaced. A missing file is not an error. */
  discardBytes(storageKey: string): Promise<void> {
    return this.bytes.delete(storageKey)
  }
}
