import { isEmail } from 'class-validator'
import { createHash } from 'node:crypto'

import { hasPlainLocalPart } from '../../common/validation/is-plain-email.decorator'
import { phoneRegionFor } from '../../customer/phone'
import { normalizeEmail } from '../../identity/user-account.service'
import { localYearOf } from '../../sales/billing/default-number-series'
import { StoredImportFile } from '../files/import-file.store'
import { FormatFile, ImportCurrency, NormalizedValue, ProblemCode } from '../format/format.types'
import { severityOf, validateRow } from '../format/validate-row'
import { scrubVoucherCode, SHORT_CODE, WEAK_CODE } from '../stage/voucher-secret'
import { CheckCode, CheckProblem } from './codes'
import { CONFIG_RULES } from './config-rules'
import { readInstant } from './instants'
import { readPhone } from './phones'
import { activityPresetRules, resourcePresetRules } from './preset-rules'

/** A key only `check` writes: not of the source, so not in the checksum. */
const INTERNAL_PREFIX = '_'
/** `sales_order_line_amounts`. */
const LINE_AMOUNT_MAX = 100_000_000
/** A document's PDF is read whole into memory, once, at commit. */
export const PDF_BYTES_MAX = 20 * 1024 * 1024
/** Where `stage` keeps a PDF: `StoredImportFile.name`, for a plain file name of the `pdf_file` column. */
const PDF_STORE_PREFIX = 'billing_pdfs/'
/** VOU-3: what we generate has 12 random characters. A source's shorter code loads as it is, and the report says so (passes design §9.5). */
const DISCOUNT_CODE_SHORT_BELOW = 12
/** What an anonymised row of the source may not bring along (design §10.3). */
const PERSONAL_COLUMNS = ['first_name', 'last_name', 'email', 'phone', 'date_of_birth', 'blocked_at', 'block_reason']

export interface RowContext {
  currency: ImportCurrency
  timezone: string
  cutoverAt: Date
  /** What `stage` stored, by its name there. Only ever looked up by a whole name, never joined into a path. */
  files: ReadonlyMap<string, StoredImportFile>
  /** `VOUCHER_CODE_PEPPER`: a code `stage` left in the clear is hashed with it here. */
  voucherPepper: Buffer
}

export interface RowResult {
  normalized: Record<string, NormalizedValue>
  problems: CheckProblem[]
  checksum: string
  /** The row does not load, though nothing is wrong enough to count as a skip: a warning says why. */
  dropped: boolean
  /** Replaces the stored raw row: a voucher's code a batch staged by an older release still holds leaves staging here. */
  raw: Record<string, string> | null
}

/** The sha256 of the normalised row (design §5.3), with sorted keys, so the order of a file's columns doesn't matter. */
const checksumOf = (normalized: Readonly<Record<string, NormalizedValue>>): string => {
  const sorted = Object.keys(normalized)
    .filter((key) => !key.startsWith(INTERNAL_PREFIX))
    .sort()
    .map((key) => [key, normalized[key]])
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
}

const without = (
  normalized: Readonly<Record<string, NormalizedValue>>,
  columns: readonly string[],
): Record<string, NormalizedValue> =>
  Object.fromEntries(Object.entries(normalized).filter(([column]) => !columns.includes(column)))

const readInstants = (file: FormatFile, row: RowResult, status: string | undefined, ctx: RowContext): void => {
  for (const column of file.columns) {
    const text = row.normalized[column.name]
    if (column.type.kind !== 'instant' || typeof text !== 'string') continue
    const reading = readInstant(text, ctx.timezone)
    if (reading.instant) {
      row.normalized[column.name] = reading.instant.toISOString()
      if (reading.local === 'ambiguous') {
        row.problems.push({ code: 'LOCAL_TIME_AMBIGUOUS', column: column.name, severity: 'warning' })
      }
    } else {
      row.normalized = without(row.normalized, [column.name])
      const code: CheckCode = 'LOCAL_TIME_MISSING'
      row.problems.push({ code, column: column.name, severity: severityOf(file, 'INSTANT_INVALID', status) })
    }
  }
}

const customerRules = (row: RowResult, ctx: RowContext): void => {
  const { normalized, problems } = row
  if (normalized.anonymised_at !== undefined) {
    row.normalized = without(normalized, PERSONAL_COLUMNS)
    return
  }
  if (normalized.first_name === undefined && normalized.last_name === undefined) {
    problems.push({ code: 'NAME_MISSING', column: 'last_name', severity: 'blocker' })
  }
  if (typeof normalized.email === 'string') {
    const email = normalizeEmail(normalized.email)
    if (isEmail(email) && hasPlainLocalPart(email)) {
      normalized.email = email
    } else {
      delete normalized.email
      problems.push({ code: 'EMAIL_INVALID', column: 'email', severity: 'warning' })
    }
  }
  if (typeof normalized.phone === 'string') {
    const raw = normalized.phone
    const phone = readPhone(raw, phoneRegionFor({ currency: ctx.currency }))
    if (phone) {
      normalized.phone = phone
      normalized.phone_raw = raw
    } else {
      delete normalized.phone
      problems.push({ code: 'PHONE_INVALID', column: 'phone', severity: 'warning' })
    }
  }
}

const bookingRules = (file: FormatFile, row: RowResult, status: string | undefined, ctx: RowContext): void => {
  const { normalized, problems } = row
  if (status === 'on_hold') {
    // A paid future booking is never dropped (design §6): money already taken can't wait in a list of skips.
    const paid = typeof normalized.paid_amount === 'number' && normalized.paid_amount > 0
    problems.push({ code: 'HOLD_NOT_MOVED', column: 'status', severity: paid ? 'blocker' : 'skip' })
  }
  // `sales_order_line_amounts`: a row that only failed at commit would stop a chunk at midnight.
  if (typeof normalized.amount === 'number' && normalized.amount > LINE_AMOUNT_MAX) {
    problems.push({
      code: 'VALUE_NOT_ALLOWED',
      column: 'amount',
      severity: severityOf(file, 'VALUE_NOT_ALLOWED', status),
    })
  }
  // The format has no refund or overpayment, so this can't be true, unless the old system took the amount down on a cancellation
  // and the money stays where it is (design §5.4).
  const { amount, paid_amount: paid } = normalized
  if (typeof amount === 'number' && typeof paid === 'number' && paid > amount && status !== 'cancelled') {
    problems.push({
      code: 'PAID_ABOVE_AMOUNT',
      column: 'paid_amount',
      severity: severityOf(file, 'VALUE_NOT_ALLOWED', status),
    })
  }
  const { starts_at: startsAt, ends_at: endsAt } = normalized
  if (typeof endsAt !== 'string') return
  if (typeof startsAt === 'string' && new Date(endsAt) <= new Date(startsAt)) {
    problems.push({
      code: 'TIME_RANGE_INVALID',
      column: 'ends_at',
      severity: severityOf(file, 'INSTANT_INVALID', status),
    })
  }
  const future = new Date(endsAt) > ctx.cutoverAt
  normalized._future = future
  if ((status === 'upcoming' && !future) || (status === 'played' && future)) {
    problems.push({ code: 'STATUS_CONTRADICTS_CUTOVER', column: 'status', severity: 'blocker' })
  }
}

/** Design §3.3, §20 case 14: `stage` left the hash and the last four, or why this code can't load (`scrubVoucherCode`). */
const voucherRules = (file: FormatFile, row: RowResult, raw: Readonly<Record<string, string>>): void => {
  const { normalized } = row
  if (raw.code_hash) normalized.code_hash = raw.code_hash
  if (raw.code_last4) normalized.code_last4 = raw.code_last4
  delete normalized.code
  if (raw.code_problem === SHORT_CODE) {
    row.problems.push({ code: SHORT_CODE, column: 'code', severity: 'blocker' })
  } else if (raw.code_problem === WEAK_CODE) {
    row.problems.push({ code: WEAK_CODE, column: 'code', severity: 'warning' })
  } else if (raw.code_problem) {
    const code = raw.code_problem as ProblemCode
    row.problems.push({ code, column: 'code', severity: severityOf(file, code, undefined) })
  }
}

/**
 * Design §17, plan I15: a class S file, so a document whose PDF can't be used is a skip by row, here, and never a commit that
 * stops. What `commit` needs of the stored file goes on the row, under keys of ours.
 */
const billingDocumentRules = (row: RowResult, ctx: RowContext): void => {
  const { normalized, problems } = row
  if (typeof normalized.pdf_file !== 'string') return
  const stored = ctx.files.get(`${PDF_STORE_PREFIX}${normalized.pdf_file}`)
  if (!stored) {
    problems.push({ code: 'PDF_NOT_FOUND', column: 'pdf_file', severity: 'skip' })
  } else if (stored.bytes > PDF_BYTES_MAX) {
    problems.push({ code: 'PDF_TOO_LARGE', column: 'pdf_file', severity: 'skip' })
  } else if (!stored.pdfSignature) {
    problems.push({ code: 'PDF_INVALID', column: 'pdf_file', severity: 'skip' })
  } else {
    normalized._pdf_store_id = stored.storeId
    normalized._pdf_bytes = stored.bytes
    normalized._pdf_sha256 = stored.sha256
  }
}

const FILE_RULES: Readonly<Record<string, (file: FormatFile, row: RowResult, ctx: RowContext) => void>> = {
  customers: (_file, row, ctx) => {
    customerRules(row, ctx)
  },
  activities: (_file, row) => {
    activityPresetRules(row)
  },
  resources: (_file, row) => {
    resourcePresetRules(row)
  },
  consents: (_file, row) => {
    if (row.normalized.given_at === undefined) {
      row.problems.push({ code: 'CONSENT_WITHOUT_DATE', column: 'given_at', severity: 'warning' })
      row.dropped = true
    }
  },
  passes: (_file, row) => {
    const { uses_total: total, uses_remaining: remaining } = row.normalized
    if (typeof total === 'number' && typeof remaining === 'number' && remaining > total) {
      row.problems.push({ code: 'PASS_REMAINING_ABOVE_TOTAL', column: 'uses_remaining', severity: 'blocker' })
    }
  },
  billing_documents: (_file, row, ctx) => {
    billingDocumentRules(row, ctx)
  },
  // A series only moves up, so one set past the cutover's year would never come back (review of 34a357b3).
  number_series: (_file, row, ctx) => {
    const { year } = row.normalized
    if (typeof year === 'number' && year > localYearOf(ctx.cutoverAt, ctx.timezone)) {
      row.problems.push({ code: 'SERIES_YEAR_PAST_CUTOVER', column: 'year', severity: 'blocker' })
    }
  },
  discount_codes: (_file, row) => {
    const { code } = row.normalized
    if (typeof code === 'string' && code.replace(/[\s-]/g, '').length < DISCOUNT_CODE_SHORT_BELOW) {
      row.problems.push({ code: 'DISCOUNT_CODE_SHORT', column: 'code', severity: 'warning' })
    }
  },
  past_payments: (_file, row) => {
    if (row.normalized.order_id === undefined && row.normalized.booking_id === undefined) {
      row.problems.push({ code: 'PAYMENT_WITHOUT_TARGET', column: 'order_id', severity: 'skip' })
    }
  },
}

/** Without the keys `check` itself added to a raw row, and with a stand-in where a voucher's code was. */
const validatableRaw = (raw: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw).filter(
      ([key]) => !key.startsWith(INTERNAL_PREFIX) && !['code_hash', 'code_last4', 'code_problem'].includes(key),
    ),
  )

/**
 * Data migration design §5.2: the row pass. One row against its own file, in TypeScript: `validateRow`, then the rules that
 * need the centre's clock, the desk's own normalisers or a second column. It reads no other row and no database.
 */
export const checkRow = (file: FormatFile, staged: Readonly<Record<string, string>>, ctx: RowContext): RowResult => {
  const raw = file.file === 'gift_vouchers' ? scrubVoucherCode(file, staged, ctx.voucherPepper) : staged
  const validated = validateRow(file, validatableRaw(raw), { currency: ctx.currency })
  const status = typeof validated.normalized.status === 'string' ? validated.normalized.status : raw.status?.trim()
  const row: RowResult = {
    normalized: validated.normalized,
    problems: [...validated.problems],
    checksum: '',
    dropped: false,
    raw: raw.code === staged.code ? null : raw,
  }
  readInstants(file, row, status, ctx)
  if (file.file === 'bookings') bookingRules(file, row, status, ctx)
  if (file.file === 'gift_vouchers') voucherRules(file, row, raw)
  FILE_RULES[file.file]?.(file, row, ctx)
  const invalidColumn = CONFIG_RULES[file.file]?.(row.normalized)
  if (invalidColumn) {
    row.problems.push({
      code: 'CONFIG_INVALID',
      column: invalidColumn,
      severity: severityOf(file, 'VALUE_NOT_ALLOWED', status),
    })
  }
  row.checksum = checksumOf(row.normalized)
  return row
}
