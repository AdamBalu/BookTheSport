import { csvFileName, CURRENCY_DECIMALS, FORMAT_FILES } from './format'
import {
  ColumnType,
  FormatColumn,
  FormatFile,
  ImportCurrency,
  MoneyType,
  NormalizedValue,
  ProblemCode,
  RowProblem,
} from './format.types'
import { parseMoney } from './parse-money'
import { hasControlCharacter, isCalendarDate, isInstant, parseTime } from './values'

const ID_MAX = 200
const FUTURE_STATUS = 'upcoming'
const PAST_STATUSES: readonly string[] = ['played', 'cancelled', 'no_show', 'on_hold']
const INT = /^-?\d+$/
const LIST_SEPARATOR = ';'
const PATH_CHARACTERS = /[/\\]/
const MANIFEST_FILE = 'manifest.json'
const PDF_FOLDER = 'billing_pdfs'
const BOM = '﻿'

/** Design §3.1: what no row class softens. */
const ALWAYS_BLOCKING: readonly ProblemCode[] = ['COLUMN_UNKNOWN', 'MONEY_TOO_MANY_DECIMALS', 'CURRENCY_MISMATCH']

type Parsed = { value: NormalizedValue } | { code: ProblemCode }

const ok = (value: NormalizedValue): Parsed => ({ value })
const bad = (code: ProblemCode): Parsed => ({ code })
const blocker = (code: ProblemCode, column: string): RowProblem => ({ code, column, severity: 'blocker' })
const stripBom = (name: string): string => (name.startsWith(BOM) ? name.slice(BOM.length) : name)

/**
 * A bad row of class M blocks and of class S is skipped. A booking is M while it is yet to happen, so a status that
 * cannot be read counts as future: a paid future booking is never dropped (design §6).
 */
export const severityOf = (file: FormatFile, code: ProblemCode, status: string | undefined): RowProblem['severity'] => {
  if (ALWAYS_BLOCKING.includes(code) || file.importClass === 'M') {
    return 'blocker'
  }
  if (file.importClass === 'S') {
    return 'skip'
  }
  return status !== undefined && PAST_STATUSES.includes(status) ? 'skip' : 'blocker'
}

const parseWhole = (text: string, min: number, max: number): Parsed => {
  if (!INT.test(text)) {
    return bad('INT_INVALID')
  }
  const value = Number(text)
  return value >= min && value <= max ? ok(value) : bad('INT_OUT_OF_RANGE')
}

const parseWholeList = (text: string, min: number, max: number): Parsed => {
  const values: number[] = []
  for (const part of text.split(LIST_SEPARATOR)) {
    const parsed = parseWhole(part.trim(), min, max)
    if ('code' in parsed) {
      return parsed
    }
    values.push(parsed.value as number)
  }
  return ok(values)
}

const parseBool = (text: string): Parsed =>
  text === 'true' || text === 'false' ? ok(text === 'true') : bad('BOOL_INVALID')

const parseText = (text: string, max: number): Parsed => {
  if (hasControlCharacter(text)) {
    return bad('TEXT_INVALID')
  }
  return Array.from(text).length > max ? bad('TEXT_TOO_LONG') : ok(text)
}

const parseFileName = (text: string): Parsed => {
  const plain = !PATH_CHARACTERS.test(text) && text !== '.' && text !== '..' && !hasControlCharacter(text)
  return plain && text.length <= ID_MAX ? ok(text) : bad('FILE_NAME_INVALID')
}

const parseMoneyCell = (text: string, type: MoneyType, currency: ImportCurrency): Parsed => {
  const parsed = parseMoney(text, CURRENCY_DECIMALS[currency])
  if (typeof parsed !== 'number') {
    return bad(parsed.code)
  }
  return parsed < 0 && type.negative !== 'allowed' ? bad(type.negative) : ok(parsed)
}

const parseTimeCell = (text: string): Parsed => {
  const minutes = parseTime(text)
  return minutes === null ? bad('TIME_INVALID') : ok(minutes)
}

const parseCell = (text: string, type: ColumnType, currency: ImportCurrency): Parsed => {
  switch (type.kind) {
    case 'id':
    case 'ref':
      return parseText(text, ID_MAX)
    case 'text':
      return parseText(text, type.max)
    case 'file_name':
      return parseFileName(text)
    case 'int':
      return parseWhole(text, type.min, type.max)
    case 'int_list':
      return parseWholeList(text, type.min, type.max)
    case 'bool':
      return parseBool(text)
    case 'date':
      return isCalendarDate(text) ? ok(text) : bad('DATE_INVALID')
    case 'instant':
      return isInstant(text) ? ok(text) : bad('INSTANT_INVALID')
    case 'time':
      return parseTimeCell(text)
    case 'money':
      return parseMoneyCell(text, type, currency)
    case 'currency':
      return text === currency ? ok(text) : bad('CURRENCY_MISMATCH')
    case 'enum':
      return type.values.includes(text) ? ok(text) : bad(type.code)
  }
}

const isRequired = (column: FormatColumn, status: string | undefined): boolean =>
  column.required === 'future' ? status === FUTURE_STATUS : column.required

/** One row against its file's declaration: types and required cells. Cross-row rules and timezones belong to `check`. */
export const validateRow = (
  file: FormatFile,
  row: Readonly<Record<string, string | undefined>>,
  ctx: { currency: ImportCurrency },
): { normalized: Record<string, NormalizedValue>; problems: RowProblem[] } => {
  const cells = new Map(Object.entries(row).map(([name, cell]) => [stripBom(name).trim(), cell?.trim() ?? '']))
  const status = cells.get('status')
  const problems: RowProblem[] = []
  const normalized: Record<string, NormalizedValue> = {}
  const add = (code: ProblemCode, column: string): void => {
    problems.push({ code, column, severity: severityOf(file, code, status) })
  }

  for (const name of cells.keys()) {
    if (!file.columns.some((column) => column.name === name)) {
      add('COLUMN_UNKNOWN', name)
    }
  }
  for (const column of file.columns) {
    const cell = cells.get(column.name) ?? ''
    if (cell === '') {
      if (isRequired(column, status)) {
        add('VALUE_REQUIRED', column.name)
      }
      continue
    }
    const parsed = parseCell(cell, column.type, ctx.currency)
    if ('code' in parsed) {
      add(parsed.code, column.name)
    } else {
      normalized[column.name] = parsed.value
    }
  }
  return { normalized, problems }
}

/** The header row, before a single row is read: a source's password hash or card token cannot ride along (design §3.1). */
export const validateHeader = (file: FormatFile, header: readonly string[]): RowProblem[] => {
  const names = header.map((name) => stripBom(name).trim())
  const problems = names.flatMap((name, index) => {
    if (!file.columns.some((column) => column.name === name)) {
      return [blocker('COLUMN_UNKNOWN', name)]
    }
    return names.indexOf(name) === index ? [] : [blocker('COLUMN_DUPLICATED', name)]
  })
  const missing = file.columns.filter((column) => column.required === true && !names.includes(column.name))
  return [...problems, ...missing.map((column) => blocker('COLUMN_MISSING', column.name))]
}

/** What the folder holds: only `customers` and the manifest are required, and nothing else may ride along. */
export const validateFileSet = (names: readonly string[]): RowProblem[] => {
  const known = [MANIFEST_FILE, PDF_FOLDER, ...FORMAT_FILES.map((file) => csvFileName(file.file))]
  const required = [MANIFEST_FILE, ...FORMAT_FILES.filter((file) => file.requiredFile).map((f) => csvFileName(f.file))]
  return [
    ...names.filter((name) => !known.includes(name)).map((name) => blocker('FILE_UNKNOWN', name)),
    ...required.filter((name) => !names.includes(name)).map((name) => blocker('FILE_MISSING', name)),
  ]
}
