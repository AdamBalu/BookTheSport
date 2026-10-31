/** Copy for the field guide, in the two languages it is published in. */
export interface GuideText {
  cs: string
  en: string
}

/** Every problem the format itself can find. The report's copy per code lives in `src/import/report/messages.ts`. */
export type ProblemCode =
  | 'FILE_UNKNOWN'
  | 'FILE_MISSING'
  | 'COLUMN_UNKNOWN'
  | 'COLUMN_MISSING'
  | 'COLUMN_DUPLICATED'
  | 'VALUE_REQUIRED'
  | 'VALUE_NOT_ALLOWED'
  | 'STATUS_UNKNOWN'
  | 'TEXT_TOO_LONG'
  | 'TEXT_INVALID'
  | 'FILE_NAME_INVALID'
  | 'INT_INVALID'
  | 'INT_OUT_OF_RANGE'
  | 'BOOL_INVALID'
  | 'DATE_INVALID'
  | 'INSTANT_INVALID'
  | 'TIME_INVALID'
  | 'MONEY_INVALID'
  | 'MONEY_TOO_MANY_DECIMALS'
  | 'MONEY_NEGATIVE'
  | 'CREDIT_NEGATIVE'
  | 'CURRENCY_MISMATCH'
  | 'MANIFEST_NOT_AN_OBJECT'
  | 'MANIFEST_FIELD_UNKNOWN'
  | 'MANIFEST_FIELD_MISSING'
  | 'MANIFEST_FIELD_INVALID'
  | 'MANIFEST_VERSION_UNSUPPORTED'

/** Names a column and a code, never a value: the report and the logs hold no personal data (design §6). */
export interface RowProblem {
  code: ProblemCode
  column: string | null
  severity: 'blocker' | 'skip' | 'warning'
}

export interface MoneyType {
  kind: 'money'
  negative: 'allowed' | 'MONEY_NEGATIVE' | 'CREDIT_NEGATIVE'
}

export type ColumnType =
  /** The source's own id: any string, stable across exports. */
  | { kind: 'id' }
  /** The `id` of a row in `file`, which commits earlier. */
  | { kind: 'ref'; file: string }
  | { kind: 'text'; max: number }
  /** A plain file name inside the export folder: no path, so it cannot point outside. */
  | { kind: 'file_name' }
  | { kind: 'int'; min: number; max: number }
  /** Whole numbers separated by `;`, normalised to an array. */
  | { kind: 'int_list'; min: number; max: number }
  | { kind: 'bool' }
  | { kind: 'date' }
  /** Shape only: reading a local time in the centre's timezone happens at `check`. */
  | { kind: 'instant' }
  /** `HH:mm`, up to `24:00`, normalised to minutes of the day. */
  | { kind: 'time' }
  /** Major units with a dot, normalised to integer minor units. `negative` is what a negative amount answers. */
  | MoneyType
  /** Must equal the centre's currency. */
  | { kind: 'currency' }
  | { kind: 'enum'; values: readonly string[]; code: 'VALUE_NOT_ALLOWED' | 'STATUS_UNKNOWN' }

export interface FormatColumn {
  name: string
  type: ColumnType
  /** `'future'`: required on a row whose `status` is `upcoming`, the source's own word for a booking yet to happen. */
  required: boolean | 'future'
  guide: GuideText
}

export interface FormatFile {
  /** The name without its extension, as in `IMPORT_COVERAGE`. The file itself is `csvFileName(file)`. */
  file: string
  entityType: string
  stage: 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
  /** Design §3.3: what a bad row may do. M must load, S may be skipped once accepted. */
  importClass: 'M' | 'S' | 'future-M-past-S'
  naturalKey: readonly string[] | null
  /** Only `customers` is required: a centre with no credit sends no file. */
  requiredFile: boolean
  /** One source id may span several rows, for example a court with two activities. */
  idRepeats: boolean
  /** `pending`: `check` validates its rows and reports totals, `commit` refuses (design §7.7). */
  status: 'ready' | 'pending'
  waitsFor: 'payments' | 'passes' | 'p4' | null
  guide: GuideText
  columns: readonly FormatColumn[]
}

/** A normalised cell. An empty cell is absent: it has no key at all. */
export type NormalizedValue = string | number | boolean | number[]

/** The centre currencies; the same two values as Prisma's `Currency`, pinned by the format spec. */
export type ImportCurrency = 'CZK' | 'EUR'
