import { encodingExists } from 'iconv-lite'

import { FORMAT_FILES } from '../format/format'
import { FormatFile } from '../format/format.types'

/** Why `adapt` stopped. A message names a file, a row and a column, never a value: the console holds no personal data. */
export class AdaptError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface ColumnMapping {
  /** The source's column. Absent means `value` fills every row. */
  from?: string
  value?: string
  /** Source value to canonical value. A value it does not list is refused, never guessed. */
  map?: Readonly<Record<string, string>>
}

export interface SourceSpec {
  file: string
  /** XLSX only. */
  sheet?: string
  /** CSV only. */
  encoding?: string
  delimiter?: string
}

export interface ProfileFile {
  target: FormatFile
  source: SourceSpec
  decimalComma: boolean
  dateFormats: readonly string[]
  columns: ReadonlyMap<string, ColumnMapping>
}

export interface MappingProfile {
  files: readonly ProfileFile[]
}

export const XLSX_EXTENSION = /\.xlsx$/i
export const DATE_TOKEN = /yyyy|MM|M|dd|d|HH|H|mm|ss/g

const UNSAFE_NAME = /[/\\:]/
const FORMAT_LITERALS = /^[^A-Za-z0-9]*$/

const invalid = (message: string): AdaptError => new AdaptError('PROFILE_INVALID', message)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((cell) => typeof cell === 'string')

const refuseUnknownKeys = (record: Record<string, unknown>, allowed: readonly string[], where: string): void => {
  const unknown = Object.keys(record).find((key) => !allowed.includes(key))
  if (unknown !== undefined) {
    throw invalid(`${where}: "${unknown}" is not a profile setting.`)
  }
}

/** A plain name inside `--in`: no path, no drive and no alternate stream, so a profile cannot read outside the folder. */
const isPlainFileName = (name: string): boolean => name !== '.' && name !== '..' && !UNSAFE_NAME.test(name)

const parseSource = (raw: unknown, where: string): SourceSpec => {
  if (!isRecord(raw) || typeof raw.file !== 'string') {
    throw invalid(`${where}: "source.file" is missing.`)
  }
  refuseUnknownKeys(raw, ['file', 'sheet', 'encoding', 'delimiter'], where)
  if (!isPlainFileName(raw.file)) {
    throw new AdaptError('FILE_NOT_ALLOWED', `${where}: the source file must be a plain name inside the input folder.`)
  }
  const { sheet, encoding, delimiter } = raw
  if (XLSX_EXTENSION.test(raw.file)) {
    if (typeof sheet !== 'string') {
      throw invalid(`${where}: an XLSX source needs "sheet".`)
    }
  } else if (typeof encoding !== 'string' || !encodingExists(encoding) || typeof delimiter !== 'string') {
    throw invalid(`${where}: a CSV source needs a known "encoding" and a "delimiter".`)
  }
  return raw as unknown as SourceSpec
}

const parseMapping = (raw: unknown, where: string): ColumnMapping => {
  if (!isRecord(raw)) {
    throw invalid(`${where}: the mapping must be an object.`)
  }
  refuseUnknownKeys(raw, ['from', 'value', 'map'], where)
  const hasFrom = typeof raw.from === 'string'
  if (hasFrom === (typeof raw.value === 'string')) {
    throw invalid(`${where}: name exactly one of "from" and "value".`)
  }
  if (raw.map !== undefined && (!hasFrom || !isStringRecord(raw.map))) {
    throw invalid(`${where}: "map" needs "from" and text values.`)
  }
  return raw
}

/** A column the format does not declare is refused here too, so a password column cannot be mapped through. */
const parseColumns = (raw: unknown, target: FormatFile, where: string): Map<string, ColumnMapping> => {
  if (!isRecord(raw)) {
    throw invalid(`${where}: "columns" is missing.`)
  }
  for (const name of Object.keys(raw)) {
    if (!target.columns.some((column) => column.name === name)) {
      throw invalid(`${where}: "${name}" is not a column of the format.`)
    }
  }
  const missing = target.columns.find((column) => column.required === true && raw[column.name] === undefined)
  if (missing) {
    throw invalid(`${where}: required column "${missing.name}" has no mapping.`)
  }
  return new Map(Object.entries(raw).map(([name, mapping]) => [name, parseMapping(mapping, `${where}, ${name}`)]))
}

const parseDateFormats = (raw: unknown, where: string): readonly string[] => {
  const formats = raw ?? []
  if (!Array.isArray(formats)) {
    throw invalid(`${where}: "dateFormats" must be a list.`)
  }
  return formats.map((format: unknown) => {
    if (
      typeof format !== 'string' ||
      !format.match(DATE_TOKEN) ||
      !FORMAT_LITERALS.test(format.replace(DATE_TOKEN, ''))
    ) {
      throw invalid(`${where}: a date format is not readable.`)
    }
    return format
  })
}

const parseFile = (raw: unknown, defaults: Record<string, unknown>, index: number): ProfileFile => {
  const entry = `files[${String(index)}]`
  if (!isRecord(raw)) {
    throw invalid(`${entry}: must be an object.`)
  }
  refuseUnknownKeys(raw, ['target', 'source', 'decimalComma', 'dateFormats', 'columns'], entry)
  const target = FORMAT_FILES.find((file) => file.file === raw.target)
  if (!target) {
    throw invalid(`${entry}: "target" is not a file of the format.`)
  }
  const decimalComma = raw.decimalComma ?? defaults.decimalComma ?? false
  if (typeof decimalComma !== 'boolean') {
    throw invalid(`${target.file}: "decimalComma" must be true or false.`)
  }
  return {
    target,
    source: parseSource(raw.source, target.file),
    decimalComma,
    dateFormats: parseDateFormats(raw.dateFormats ?? defaults.dateFormats, target.file),
    columns: parseColumns(raw.columns, target, target.file),
  }
}

/** A mapping profile (design §3.2), checked whole before a source file is opened. It holds no data. */
export const parseProfile = (json: unknown): MappingProfile => {
  if (!isRecord(json) || !Array.isArray(json.files) || json.files.length === 0) {
    throw invalid('The profile needs a list of "files".')
  }
  refuseUnknownKeys(json, ['name', 'decimalComma', 'dateFormats', 'files'], 'Profile')
  const files = json.files.map((file, index) => parseFile(file, json, index))
  const targets = files.map((file) => file.target.file)
  const repeated = targets.find((target, index) => targets.indexOf(target) !== index)
  if (repeated !== undefined) {
    throw invalid(`${repeated}: only one source may fill a file.`)
  }
  return { files }
}
