import { once } from 'node:events'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { finished } from 'node:stream/promises'

import { csvFileName } from '../format/format'
import { FormatColumn } from '../format/format.types'
import { validateManifest } from '../format/manifest'
import { AdaptError, ColumnMapping, DATE_TOKEN, parseProfile, ProfileFile, XLSX_EXTENSION } from './profile'
import { assertReadableFile, readSource, SourceCell, SourceRow } from './read-source'
import { verifyWorkbook } from './verify-workbook'

/** Far above any centre's export, and small enough that a wrong file is refused before it fills the disk. */
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024
const MANIFEST_FILE = 'manifest.json'
const PART_SUFFIX = '.part'
const CSV_QUOTE_NEEDED = /[",\r\n]/
const GROUPING = /\s/g
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\/-]/g
const ISO_DATE_END = 10
const ISO_TIME_START = 11
const ISO_TIME_END = 16
const TWO_DIGITS = 2

export interface AdaptOptions {
  profile: string
  in: string
  out: string
  maxFileBytes?: number
}

export interface AdaptResult {
  /** Rows written per canonical file. */
  rows: Record<string, number>
}

type DateKind = 'date' | 'instant' | 'time'
type Formats = ReadonlyMap<DateKind, readonly RegExp[]>

const TOKEN_PATTERNS: Record<string, string> = {
  yyyy: '(?<y>\\d{4})',
  MM: '(?<m>\\d{2})',
  M: '(?<m>\\d{1,2})',
  dd: '(?<d>\\d{2})',
  d: '(?<d>\\d{1,2})',
  HH: '(?<h>\\d{2})',
  H: '(?<h>\\d{1,2})',
  mm: '(?<i>\\d{2})',
  ss: '\\d{2}',
}

const compileFormat = (format: string): RegExp => {
  const literals = format.split(DATE_TOKEN).map((literal) => literal.replace(REGEX_SPECIAL, '\\$&'))
  const tokens = format.match(DATE_TOKEN) ?? []
  const pattern = literals.map((literal, index) => `${literal}${TOKEN_PATTERNS[tokens[index] ?? ''] ?? ''}`).join('')
  return new RegExp(`^${pattern}$`)
}

const kindOfFormat = (format: string): DateKind => {
  const hasDate = format.includes('yyyy')
  const hasTime = format.includes('H')
  if (hasDate) {
    return hasTime ? 'instant' : 'date'
  }
  return 'time'
}

/** Compiled once per file: a booking file has hundreds of thousands of date cells. */
const compileFormats = (file: ProfileFile): Formats => {
  const formats = new Map<DateKind, RegExp[]>()
  for (const format of file.dateFormats) {
    const kind = kindOfFormat(format)
    formats.set(kind, [...(formats.get(kind) ?? []), compileFormat(format)])
  }
  return formats
}

const dateKindOf = (column: FormatColumn): DateKind | null => {
  const { kind } = column.type
  return kind === 'date' || kind === 'instant' || kind === 'time' ? kind : null
}

/** Excel stores a date cell as wall-clock time, which the reader hands over in the Date's UTC fields. */
const renderExcelDate = (value: Date, kind: DateKind | null): string => {
  const iso = value.toISOString()
  if (kind === 'instant') {
    return iso.slice(0, ISO_TIME_END)
  }
  return kind === 'time' ? iso.slice(ISO_TIME_START, ISO_TIME_END) : iso.slice(0, ISO_DATE_END)
}

const renderMatch = (groups: Record<string, string | undefined>, kind: DateKind): string => {
  const pad = (part = ''): string => part.padStart(TWO_DIGITS, '0')
  const date = `${groups.y ?? ''}-${pad(groups.m)}-${pad(groups.d)}`
  const time = `${pad(groups.h)}:${pad(groups.i)}`
  return { date, instant: `${date}T${time}`, time }[kind]
}

/**
 * A cell in the format's own shape. A cell that fits no declared shape stays as it is, so `validateRow` names it at
 * `check` beside every other bad row, instead of one bad date stopping the whole export here.
 */
const convertCell = (cell: SourceCell, column: FormatColumn, file: ProfileFile, formats: Formats): string => {
  const kind = dateKindOf(column)
  if (cell instanceof Date) {
    return renderExcelDate(cell, kind)
  }
  if (kind) {
    for (const pattern of formats.get(kind) ?? []) {
      const groups = pattern.exec(cell)?.groups
      if (groups) {
        return renderMatch(groups, kind)
      }
    }
    return cell
  }
  return column.type.kind === 'money' && file.decimalComma ? cell.replace(GROUPING, '').replace(',', '.') : cell
}

const csvCell = (text: string): string => (CSV_QUOTE_NEEDED.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

const csvLine = (cells: readonly string[]): string => `${cells.map(csvCell).join(',')}\n`

const textOf = (cell: SourceCell | undefined): string => {
  if (cell === undefined) {
    return ''
  }
  return cell instanceof Date ? renderExcelDate(cell, null) : cell
}

interface BoundColumn {
  column: FormatColumn
  mapping: ColumnMapping
  /** `null` for a fixed value. */
  index: number | null
}

const bindColumns = (file: ProfileFile, header: SourceRow): BoundColumn[] => {
  const names = header.cells.map(textOf)
  return file.target.columns.flatMap((column): BoundColumn[] => {
    const mapping = file.columns.get(column.name)
    if (!mapping) {
      return []
    }
    if (mapping.from === undefined) {
      return [{ column, mapping, index: null }]
    }
    if (names.filter((name) => name === mapping.from).length !== 1) {
      throw new AdaptError(
        'SOURCE_COLUMN_MISSING',
        `${file.source.file}: the header must hold column "${mapping.from}" exactly once (${file.target.file}.${column.name}).`,
      )
    }
    return [{ column, mapping, index: names.indexOf(mapping.from) }]
  })
}

const outputCell = (bound: BoundColumn, row: SourceRow, file: ProfileFile, formats: Formats): string => {
  const { column, mapping, index } = bound
  if (index === null) {
    return mapping.value ?? ''
  }
  const cell = row.cells[index] ?? ''
  if (!mapping.map) {
    return convertCell(cell, column, file, formats)
  }
  const text = textOf(cell)
  if (Object.hasOwn(mapping.map, text)) {
    return mapping.map[text] ?? ''
  }
  if (text === '') {
    return ''
  }
  throw new AdaptError(
    'VALUE_UNMAPPED',
    `${file.source.file}, row ${String(row.row)}, column "${mapping.from ?? ''}": the value is not in the map of ${file.target.file}.${column.name}.`,
  )
}

/** Only mapped columns reach the output, so a password or card column in the source goes no further than this loop. */
const adaptFile = async (file: ProfileFile, inDir: string, partPath: string, maxBytes: number): Promise<number> => {
  const sourcePath = assertReadableFile(inDir, file.source.file, maxBytes)
  const formats = compileFormats(file)
  const output = createWriteStream(partPath, { encoding: 'utf8' })
  const write = async (line: string): Promise<void> => {
    if (!output.write(line)) {
      await once(output, 'drain')
    }
  }
  let columns: BoundColumn[] | null = null
  let rows = 0
  try {
    for await (const row of readSource(sourcePath, file.source)) {
      if (columns) {
        const bound = columns
        await write(csvLine(bound.map((column) => outputCell(column, row, file, formats))))
        rows += 1
      } else {
        columns = bindColumns(file, row)
        await write(csvLine(columns.map(({ column }) => column.name)))
      }
    }
    if (!columns) {
      throw new AdaptError('SOURCE_UNREADABLE', `${file.source.file} has no header row.`)
    }
  } finally {
    output.end()
    await finished(output)
  }
  return rows
}

/** JSON's own error can quote the file, so it does not go on. */
const readJson = (path: string, label: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new AdaptError('JSON_UNREADABLE', `${label} is not readable JSON.`)
  }
}

/** The manifest holds what only the operator knows on the day: the cutover and the figures read off the old screens. */
const readManifest = (inDir: string, maxBytes: number): string => {
  const path = assertReadableFile(inDir, MANIFEST_FILE, maxBytes)
  const { problems } = validateManifest(readJson(path, MANIFEST_FILE))
  if (problems.length > 0) {
    const named = problems.map((problem) => `${problem.code} ${problem.column ?? ''}`.trim()).join(', ')
    throw new AdaptError('MANIFEST_INVALID', `${MANIFEST_FILE} is not valid: ${named}.`)
  }
  return readFileSync(path, 'utf8')
}

/**
 * Source files to the canonical folder (design §3.2). No database and no centre. Files take their real names only when
 * every one succeeded, so a refusal leaves nothing `stage` could take for an export.
 */
export const adapt = async (options: AdaptOptions): Promise<AdaptResult> => {
  const inDir = resolve(options.in)
  const out = resolve(options.out)
  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const profile = parseProfile(readJson(resolve(options.profile), 'The profile'))
  const manifest = readManifest(inDir, maxBytes)
  if (existsSync(out) && readdirSync(out).length > 0) {
    throw new AdaptError('OUT_NOT_EMPTY', 'The output folder must be empty, so a stale file cannot be staged.')
  }
  const workbooks = new Set(profile.files.map((file) => file.source.file).filter((name) => XLSX_EXTENSION.test(name)))
  for (const name of workbooks) {
    await verifyWorkbook(assertReadableFile(inDir, name, maxBytes), name, maxBytes)
  }
  mkdirSync(out, { recursive: true })

  const rows: Record<string, number> = {}
  const partOf = (file: ProfileFile): string => join(out, `${csvFileName(file.target.file)}${PART_SUFFIX}`)
  try {
    for (const file of profile.files) {
      rows[file.target.file] = await adaptFile(file, inDir, partOf(file), maxBytes)
    }
  } catch (err) {
    profile.files.forEach((file) => {
      rmSync(partOf(file), { force: true })
    })
    throw err
  }
  for (const file of profile.files) {
    renameSync(partOf(file), join(out, csvFileName(file.target.file)))
  }
  writeFileSync(join(out, MANIFEST_FILE), manifest)
  return { rows }
}
