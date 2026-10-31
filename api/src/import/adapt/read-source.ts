import { parse } from 'csv-parse'
import { CellValue, stream as excelStream } from 'exceljs'
import { decodeStream } from 'iconv-lite'
import { createReadStream, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import { AdaptError, SourceSpec, XLSX_EXTENSION } from './profile'

/** A source cell. Excel's date cells stay dates here, so a date is never read through a text format. */
export type SourceCell = string | Date

export interface SourceRow {
  /** Where the person opening the export finds it: the header is row 1. */
  row: number
  cells: readonly SourceCell[]
}

/** One long note fits many times over; a longer record means the delimiter or a quote is wrong. */
const MAX_RECORD_BYTES = 16 * 1024 * 1024

/**
 * A path inside `--in`, only when it is a regular file under the limit. Refusing a symbolic link keeps a plain name from
 * leading outside the folder.
 */
export const assertReadableFile = (dir: string, name: string, maxBytes: number): string => {
  const path = join(dir, name)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile()) {
    throw new AdaptError('SOURCE_MISSING', `${name} is not a file in the input folder.`)
  }
  if (stat.size > maxBytes) {
    throw new AdaptError('FILE_TOO_LARGE', `${name} is larger than the limit of ${String(maxBytes)} bytes.`)
  }
  return path
}

const isBlank = (cells: readonly SourceCell[]): boolean => cells.every((cell) => cell === '')

/** csv-parse's own message can quote a cell, so only its code and line number go on. */
const csvError = (name: string, err: unknown): AdaptError => {
  const { code, lines } = err as { code?: unknown; lines?: unknown }
  const at = typeof lines === 'number' ? ` at line ${String(lines)}` : ''
  const reason = typeof code === 'string' ? ` (${code})` : ''
  return new AdaptError('SOURCE_UNREADABLE', `${name} could not be read${at}${reason}.`)
}

async function* readCsv(path: string, source: SourceSpec): AsyncGenerator<SourceRow> {
  const parser = parse({ delimiter: source.delimiter, max_record_size: MAX_RECORD_BYTES, skip_empty_lines: true })
  const input = createReadStream(path)
  // A failure reaches the loop below through the parser, which the pipeline destroys with the same error.
  pipeline(input, decodeStream(source.encoding ?? ''), parser).catch(() => undefined)
  let row = 0
  try {
    for await (const cells of parser as AsyncIterable<string[]>) {
      row += 1
      const trimmed = cells.map((cell) => cell.trim())
      if (!isBlank(trimmed)) {
        yield { row, cells: trimmed }
      }
    }
  } catch (err) {
    throw csvError(source.file, err)
  } finally {
    input.destroy()
  }
}

const cellText = (value: CellValue): SourceCell => {
  if (value === null || value === undefined) {
    return ''
  }
  if (value instanceof Date) {
    return value
  }
  if (typeof value === 'string') {
    return value.trim()
  }
  if (typeof value !== 'object') {
    return String(value)
  }
  if ('richText' in value) {
    return value.richText
      .map((part) => part.text)
      .join('')
      .trim()
  }
  if ('result' in value) {
    return cellText(value.result)
  }
  if ('error' in value) {
    return value.error
  }
  return 'text' in value ? cellText(value.text) : ''
}

async function* readWorkbook(path: string, source: SourceSpec): AsyncGenerator<SourceRow> {
  const input = createReadStream(path)
  const reader = new excelStream.xlsx.WorkbookReader(input, {
    entries: 'ignore',
    sharedStrings: 'cache',
    styles: 'cache',
    hyperlinks: 'ignore',
    worksheets: 'emit',
  })
  let found = false
  try {
    for await (const sheet of reader) {
      // The stream reader sets `name`, which its published types leave out.
      const wanted = (sheet as unknown as { name: string }).name === source.sheet
      found ||= wanted
      // Every sheet is read through, wanted or not: the reader deletes a deferred sheet's temp file when it moves on, and
      // a stream nobody read then fails on the missing file, outside any try.
      for await (const raw of sheet) {
        // `values` is sparse and starts at 1, as Excel's columns do.
        const cells = wanted ? Array.from((raw.values as CellValue[]).slice(1), cellText) : []
        if (wanted && !isBlank(cells)) {
          yield { row: raw.number, cells }
        }
      }
    }
  } catch {
    throw new AdaptError('SOURCE_UNREADABLE', `${source.file} is not a readable workbook.`)
  } finally {
    input.destroy()
  }
  if (!found) {
    throw new AdaptError('SHEET_MISSING', `${source.file} has no sheet "${source.sheet ?? ''}".`)
  }
}

/** Row by row, the header first. A workbook has been through `verifyWorkbook` by now. Nothing is held in memory but the current row. */
export const readSource = (path: string, source: SourceSpec): AsyncGenerator<SourceRow> =>
  XLSX_EXTENSION.test(source.file) ? readWorkbook(path, source) : readCsv(path, source)
