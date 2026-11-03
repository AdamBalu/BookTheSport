import { Injectable } from '@nestjs/common'
import { parse } from 'csv-parse'
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { AppConfigService } from '../../config/app-config.service'
import { ImportDb } from '../db/import-db.service'
import { FormatFile } from '../format/format.types'
import { ImportRefusal } from '../refusal'
import { scrubVoucherCode } from './voucher-secret'

/** Design §5.2: rows per statement. */
const CHUNK_ROWS = 2_000
/** One long note fits many times over; a longer record means a quote is wrong. */
const MAX_RECORD_BYTES = 16 * 1024 * 1024
const NUL = /\0/g
/**
 * jsonb refuses NUL, and its error would stop the whole folder and could quote the row. Any other control character is
 * refused by every column type at `check` (`hasControlCharacter`), so the row gets its own problem there.
 */
const NUL_STAND_IN = '\u0001'
const NATURAL_KEY_SEPARATOR = '|'

/** A uuid v7 (design §5.2), so a batch's new rows are in time order on disk as the database's own ids are. */
const uuidV7 = (now: number = Date.now()): string => {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(now, 0, 6)
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x70, 6)
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8)
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

const fatalUtf8 = (): Transform => {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      try {
        done(null, decoder.decode(chunk, { stream: true }))
      } catch (err) {
        done(err as Error)
      }
    },
    flush(done) {
      try {
        done(null, decoder.decode())
      } catch (err) {
        done(err as Error)
      }
    },
  })
}

/** csv-parse's own message can quote a cell, so only its code and line go on. */
const unreadable = (name: string, err: unknown): ImportRefusal => {
  const { code, lines } = err as { code?: unknown; lines?: unknown }
  const at = typeof lines === 'number' ? ` at line ${String(lines)}` : ''
  const reason = typeof code === 'string' ? ` (${code})` : ''
  return new ImportRefusal('FILE_UNREADABLE', `${name} is not readable as UTF-8 CSV${at}${reason}.`)
}

/** The records of a canonical CSV, header first. Strict: an invalid byte or a row of the wrong width refuses the file. */
export async function* readCsvRecords(name: string, path: string): AsyncGenerator<string[]> {
  const parser = parse({ bom: true, max_record_size: MAX_RECORD_BYTES, skip_empty_lines: true })
  const input = createReadStream(path)
  // A failure reaches the loop below through the parser, which the pipeline destroys with the same error.
  pipeline(input, fatalUtf8(), parser).catch(() => undefined)
  try {
    for await (const record of parser as AsyncIterable<string[]>) yield record
  } catch (err) {
    throw unreadable(name, err)
  } finally {
    input.destroy()
  }
}

/** Only what has a value: an empty cell is absent (design §3.1). */
const rawOf = (header: readonly string[], cells: readonly string[]): Record<string, string> => {
  const raw: Record<string, string> = {}
  header.forEach((column, index) => {
    const cell = cells[index] ?? ''
    if (cell.trim() !== '') raw[column] = cell.replace(NUL, NUL_STAND_IN)
  })
  return raw
}

/** The source's id, or what stands for one in a file that has none: its natural key. */
const externalIdOf = (file: FormatFile, raw: Readonly<Record<string, string>>): string | null => {
  const id = raw.id?.trim()
  if (id) return id
  if (!file.naturalKey) return null
  const parts = file.naturalKey.map((column) => raw[column]?.trim() ?? '')
  return parts.every((part) => part !== '') ? parts.join(NATURAL_KEY_SEPARATOR) : null
}

export interface StagingScope {
  batchId: string
  centreId: string
}

/**
 * Data migration design §5.2, plan P4: staging is loaded by the platform client, tagged with centre and batch, in chunks of
 * one `jsonb_populate_recordset` statement and one short transaction each, with no COPY so PGlite and PostgreSQL work alike.
 * A raw cell is stored as it came, for `check` to read, but for a voucher's code, which never comes here (review M4).
 */
@Injectable()
export class StagingWriter {
  constructor(
    private readonly db: ImportDb,
    private readonly config: AppConfigService,
  ) {}

  /** Answers the rows written. The caller has already validated the header. */
  async load(scope: StagingScope, file: FormatFile, name: string, path: string): Promise<number> {
    let header: string[] | null = null
    let chunk: Record<string, unknown>[] = []
    let rowNo = 0
    for await (const cells of readCsvRecords(name, path)) {
      if (!header) {
        header = cells.map((column) => column.trim())
        continue
      }
      rowNo += 1
      const cellsByColumn = rawOf(header, cells)
      const raw =
        file.file === 'gift_vouchers'
          ? scrubVoucherCode(file, cellsByColumn, this.config.voucherCodePepper)
          : cellsByColumn
      chunk.push({
        batch_id: scope.batchId,
        centre_id: scope.centreId,
        entity_type: file.entityType,
        seq: rowNo,
        file: file.file,
        row_no: rowNo,
        external_id: externalIdOf(file, raw),
        raw,
        target_id: uuidV7(),
      })
      if (chunk.length >= CHUNK_ROWS) {
        await this.write(chunk)
        chunk = []
      }
    }
    if (chunk.length > 0) await this.write(chunk)
    return rowNo
  }

  private write(rows: readonly Record<string, unknown>[]): Promise<number> {
    return this.db.platform(
      (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO import_staging."row" (batch_id, centre_id, entity_type, seq, file, row_no, external_id, raw, target_id)
           SELECT batch_id, centre_id, entity_type, seq, file, row_no, external_id, raw, target_id
           FROM jsonb_populate_recordset(NULL::import_staging."row", $1::jsonb)`,
          JSON.stringify(rows),
        ),
      'long',
    )
  }
}
