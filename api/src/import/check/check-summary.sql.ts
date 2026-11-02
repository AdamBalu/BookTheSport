import { addDays, instantAt, subtractMonths, todayIn } from '../../catalogue/availability/local-time'
import { TenantTx } from '../db/import-db.service'
import { CURRENCY_DECIMALS, FORMAT_FILES } from '../format/format'
import { FormatFile, ImportCurrency } from '../format/format.types'
import { Manifest } from '../format/manifest'
import { parseMoney } from '../format/parse-money'
import { AfterGoLive, EntityLine, MoneyLine, ReportModel } from '../report/sheets'
import { BatchProblem, CheckProblem, LocatedProblem } from './codes'
import { STAGING } from './cross-row.sql'

const LOADS = `r.plan IN ('create', 'adopt', 'update', 'unchanged')`
const BLOCKED = `coalesce(r.problems @> '[{"severity":"blocker"}]', false)`
const FIRST_DAY_HOURS = 24
/** `StudentStatusExpiryTask`: a notice goes out 14 days before the end, and a missed run is made up for over 3 days. */
const STUDENT_NOTICE_DAYS = 14
const STUDENT_CATCH_UP_DAYS = 3
const HOUR_MS = 3_600_000
const DEFAULT_LEAD_HOURS = 24
const DEFAULT_ANONYMISE_MONTHS = 36
/** The grouping `controlTotals` compares with. A count stays a count. */
const MINOR_PER_MAJOR_DIGITS = (currency: ImportCurrency): number => CURRENCY_DECIMALS[currency]

interface SummaryInput {
  batchId: string
  centreId: string
  files: readonly FormatFile[]
  batchProblems: readonly BatchProblem[]
  manifest: Manifest
  erasedCount: number
  currency: ImportCurrency
  timezone: string
  cutoverAt: Date
}

const majorUnits = (minor: bigint, currency: ImportCurrency): string => {
  const decimals = MINOR_PER_MAJOR_DIGITS(currency)
  const negative = minor < 0n
  const digits = (negative ? -minor : minor).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  return `${negative ? '-' : ''}${whole}.${digits.slice(digits.length - decimals)}`
}

const entityLines = async (tx: TenantTx, { batchId, files }: SummaryInput): Promise<EntityLine[]> => {
  const rows = await tx.$queryRawUnsafe<(Omit<EntityLine, 'file'> & { file: string })[]>(
    `SELECT r.file,
       count(*)::int AS rows,
       count(*) FILTER (WHERE r.plan = 'create')::int AS created,
       count(*) FILTER (WHERE r.plan = 'adopt')::int AS adopted,
       count(*) FILTER (WHERE r.plan = 'update')::int AS updated,
       count(*) FILTER (WHERE r.plan = 'unchanged')::int AS unchanged,
       count(*) FILTER (WHERE r.plan IN ('skip', 'tombstoned'))::int AS skipped,
       count(*) FILTER (WHERE ${BLOCKED})::int AS blocked
     FROM ${STAGING} r WHERE r.batch_id = $1::uuid GROUP BY r.file`,
    batchId,
  )
  const byFile = new Map(rows.map((row) => [row.file, row]))
  return files.flatMap((file) => {
    const line = byFile.get(file.file)
    return line ? [line] : []
  })
}

/** Every row with a problem, in commit order: the id a person finds in the export is the row's own or its customer's. */
const locatedProblems = async (tx: TenantTx, input: SummaryInput): Promise<LocatedProblem[]> => {
  const rows = await tx.$queryRawUnsafe<
    { file: string; row_no: number; id: string | null; problems: CheckProblem[] }[]
  >(
    `SELECT r.file, r.row_no, coalesce(r.raw->>'id', r.raw->>'customer_id', r.raw->>'booking_id', r.external_id) AS id,
            r.problems
     FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.problems IS NOT NULL`,
    input.batchId,
  )
  const order = new Map(FORMAT_FILES.map((file, index) => [file.file, index]))
  rows.sort((a, b) => (order.get(a.file) ?? 0) - (order.get(b.file) ?? 0) || a.row_no - b.row_no)
  return [
    ...input.batchProblems.map(({ file, id, ...problem }) => ({ ...problem, file, row: null, id })),
    ...rows.flatMap(({ file, row_no: row, id, problems }) =>
      problems.map((problem) => ({ ...problem, file, row, id })),
    ),
  ]
}

const sumOf = async (tx: TenantTx, batchId: string, file: string, column: string, where: string): Promise<bigint> => {
  const [row] = await tx.$queryRawUnsafe<{ total: bigint | null }[]>(
    `SELECT sum((r.normalized->>$3)::bigint)::bigint AS total FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND ${where}`,
    batchId,
    file,
    column,
  )
  return BigInt(row?.total ?? 0)
}

const countOf = async (tx: TenantTx, batchId: string, file: string, where: string): Promise<number> => {
  const [row] = await tx.$queryRawUnsafe<{ total: number }[]>(
    `SELECT count(*)::int AS total FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.file = $2 AND ${where}`,
    batchId,
    file,
  )
  return row?.total ?? 0
}

const FUTURE_OPEN = `r.normalized->>'_future' = 'true' AND r.normalized->>'status' = 'upcoming'`

/** Design §6, §7.5, §7.7: source total against what would open, with the figures read off the old system's own screens. */
const moneyLines = async (tx: TenantTx, input: SummaryInput): Promise<MoneyLine[]> => {
  const { batchId, currency, manifest, files } = input
  const money = (minor: bigint): string => majorUnits(minor, currency)
  const isPending = (name: string): boolean => files.find((file) => file.file === name)?.status === 'pending'
  const opens = (name: string, value: string): string | null => (isPending(name) ? null : value)
  const control = manifest.controlTotals
  const controlMoney = (text: string | undefined): string | null => {
    if (text === undefined) return null
    const minor = parseMoney(text, CURRENCY_DECIMALS[currency])
    return typeof minor === 'number' ? money(BigInt(minor)) : text
  }
  const notErased = `r.plan IS DISTINCT FROM 'tombstoned'`
  const customers = await countOf(tx, batchId, 'customers', notErased)
  const futureBookings = await countOf(tx, batchId, 'bookings', FUTURE_OPEN)
  // One pass over two activities is two rows with one id (design §3.3).
  const distinctPasses = async (where: string): Promise<number> => {
    const [row] = await tx.$queryRawUnsafe<{ total: number }[]>(
      `SELECT count(DISTINCT r.external_id)::int AS total FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'passes' AND ${where}`,
      batchId,
    )
    return row?.total ?? 0
  }
  const credit = await sumOf(tx, batchId, 'credit_balances', 'balance', notErased)
  const erasedCredit = await sumOf(tx, batchId, 'credit_balances', 'balance', `r.plan = 'tombstoned'`)
  const debts = await sumOf(tx, batchId, 'debts', 'amount', notErased)
  const vouchers = await sumOf(tx, batchId, 'gift_vouchers', 'remaining_value', notErased)
  const charged = await sumOf(tx, batchId, 'bookings', 'amount', FUTURE_OPEN)
  const settled = await sumOf(tx, batchId, 'bookings', 'paid_amount', FUTURE_OPEN)
  const past = await sumOf(tx, batchId, 'past_payments', 'amount', notErased)
  const loadedCredit = await sumOf(tx, batchId, 'credit_balances', 'balance', LOADS)
  const loadedDebts = await sumOf(tx, batchId, 'debts', 'amount', LOADS)
  const loadedVouchers = await sumOf(tx, batchId, 'gift_vouchers', 'remaining_value', LOADS)
  const loadedCharged = await sumOf(tx, batchId, 'bookings', 'amount', `${FUTURE_OPEN} AND ${LOADS}`)
  const loadedSettled = await sumOf(tx, batchId, 'bookings', 'paid_amount', `${FUTURE_OPEN} AND ${LOADS}`)
  const loadedPast = await sumOf(tx, batchId, 'past_payments', 'amount', LOADS)
  const count = (value: number | undefined): string | null => (value === undefined ? null : String(value))
  return [
    {
      kind: 'customers',
      source: String(customers),
      opens: String(await countOf(tx, batchId, 'customers', LOADS)),
      control: count(control.customers),
    },
    {
      kind: 'future_bookings',
      source: String(futureBookings),
      opens: String(await countOf(tx, batchId, 'bookings', `${FUTURE_OPEN} AND ${LOADS}`)),
      control: count(control.futureBookings),
    },
    {
      kind: 'active_passes',
      source: String(await distinctPasses(notErased)),
      opens: opens('passes', String(await distinctPasses(LOADS))),
      control: count(control.activePasses),
    },
    {
      kind: 'credit',
      source: money(credit),
      opens: opens('credit_balances', money(loadedCredit)),
      control: controlMoney(control.totalCredit),
    },
    { kind: 'credit_of_erased', source: money(erasedCredit), opens: money(0n), control: null },
    {
      kind: 'debts',
      source: money(debts),
      opens: opens('debts', money(loadedDebts)),
      control: controlMoney(control.totalDebts),
    },
    {
      kind: 'vouchers',
      source: money(vouchers),
      opens: opens('gift_vouchers', money(loadedVouchers)),
      control: controlMoney(control.remainingVoucherValue),
    },
    { kind: 'future_charged', source: money(charged), opens: money(loadedCharged), control: null },
    { kind: 'future_settled', source: money(settled), opens: money(loadedSettled), control: null },
    { kind: 'past_payments', source: money(past), opens: money(loadedPast), control: null },
  ]
}

const settingOf = async (
  tx: TenantTx,
  { batchId, centreId }: SummaryInput,
  fileColumn: string,
  liveColumn: 'reminder_lead_hours' | 'anonymise_after_months',
  fallback: number,
): Promise<number> => {
  const [row] = await tx.$queryRawUnsafe<{ value: number | null }[]>(
    `SELECT coalesce(
       (SELECT (r.normalized->>$2)::int FROM ${STAGING} r
        WHERE r.batch_id = $1::uuid AND r.file = 'centre_settings' AND ${LOADS} LIMIT 1),
       (SELECT s.${liveColumn} FROM centre_settings s WHERE s.centre_id = $3::uuid)) AS value`,
    batchId,
    fileColumn,
    centreId,
  )
  return row?.value ?? fallback
}

/**
 * Design §6, §9: what the move will cause, from what will load, by the rule of each job: `BookingReminders.writeDue`,
 * `StudentStatusExpiryTask`, `inactiveProfilesWhere`, `owedPastDueOf` and the CUS-4 suggestion. Each counts as of the cutover,
 * which the runbook keeps within a night of the go-live. Student notices: the daily task of the first 14 days reaches a status
 * ending from 11 days after the cutover to 28 days after it. One ending sooner gets no notice, as for any missed run.
 */
const afterGoLive = async (tx: TenantTx, input: SummaryInput): Promise<AfterGoLive> => {
  const { batchId, cutoverAt, timezone } = input
  const lead = await settingOf(tx, input, 'reminder_lead_hours', 'reminder_lead_hours', DEFAULT_LEAD_HOURS)
  const months = await settingOf(
    tx,
    input,
    'anonymise_after_months',
    'anonymise_after_months',
    DEFAULT_ANONYMISE_MONTHS,
  )
  const reminderEnd = new Date(cutoverAt.getTime() + (FIRST_DAY_HOURS + lead) * HOUR_MS)
  const firstDay = todayIn(timezone, cutoverAt)
  const noticeFrom = addDays(firstDay, STUDENT_NOTICE_DAYS - STUDENT_CATCH_UP_DAYS)
  const noticeEnd = addDays(firstDay, STUDENT_NOTICE_DAYS * 2)
  // As `inactivityCutoff`, which `customer-data-public-surface` keeps out of reach: the local day N months back.
  const cutoff = instantAt(subtractMonths(todayIn(timezone, cutoverAt), months), 0, timezone)
  const [row] = await tx.$queryRawUnsafe<AfterGoLive[]>(
    `WITH customer AS (
       SELECT r.external_id, r.normalized FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND ${LOADS}
     ), phones AS (
       SELECT normalized->>'phone' AS phone, count(DISTINCT coalesce(normalized->>'_duplicate_of', external_id))::int AS people
       FROM customer WHERE normalized->>'phone' IS NOT NULL AND normalized->>'anonymised_at' IS NULL GROUP BY 1
     )
     SELECT
       (SELECT count(DISTINCT (coalesce(r.normalized->>'order_id', r.external_id), r.normalized->>'starts_at'))::int
        FROM ${STAGING} r JOIN customer c ON c.external_id = r.normalized->>'customer_id'
        WHERE r.batch_id = $1::uuid AND r.file = 'bookings' AND ${LOADS} AND $4::int > 0
          AND r.normalized->>'status' = 'upcoming' AND c.normalized->>'email' IS NOT NULL
          AND (r.normalized->>'starts_at')::timestamptz > $2::timestamptz
          AND (r.normalized->>'starts_at')::timestamptz <= $3::timestamptz
          -- alreadyTold: one booked inside its lead was told when it was booked, and gets no reminder.
          AND coalesce((r.normalized->>'created_at')::timestamptz, $2::timestamptz)
              <= (r.normalized->>'starts_at')::timestamptz - make_interval(hours => $4::int)) AS "remindersFirstDay",
       (SELECT count(*)::int FROM ${STAGING} r
        JOIN ${STAGING} g ON g.batch_id = r.batch_id AND g.file = 'customer_groups'
          AND g.external_id = r.normalized->>'group_id' AND g.normalized->>'validity_kind' = 'document'
          AND g.normalized->>'join_rule' = 'desk_verified'
        WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND ${LOADS}
          AND (r.normalized->>'valid_until')::date >= $7::date
          AND (r.normalized->>'valid_until')::date <= $5::date
          -- Only a status's latest end is its end: an earlier row was renewed by a later or an open one.
          AND NOT EXISTS (SELECT 1 FROM ${STAGING} o WHERE o.batch_id = r.batch_id AND o.file = r.file
                          AND o.normalized->>'customer_id' = r.normalized->>'customer_id'
                          AND o.normalized->>'group_id' = r.normalized->>'group_id' AND o.seq <> r.seq
                          AND (o.normalized->>'valid_until' IS NULL
                               OR (o.normalized->>'valid_until')::date > (r.normalized->>'valid_until')::date))
       ) AS "studentNoticesFortnight",
       (SELECT count(*)::int FROM customer c
        WHERE c.normalized->>'anonymised_at' IS NULL AND c.normalized->>'_duplicate_of' IS NULL
          AND (c.normalized->>'created_at')::timestamptz < $6::timestamptz
          AND (c.normalized->>'last_visit_at' IS NULL OR (c.normalized->>'last_visit_at')::timestamptz < $6::timestamptz)
          AND NOT EXISTS (SELECT 1 FROM ${STAGING} b WHERE b.batch_id = $1::uuid AND b.file = 'bookings'
                          AND b.normalized->>'customer_id' = c.external_id
                          AND (b.normalized->>'ends_at')::timestamptz >= $6::timestamptz)
          AND NOT EXISTS (SELECT 1 FROM ${STAGING} v WHERE v.batch_id = $1::uuid AND v.file = 'visits'
                          AND v.normalized->>'customer_id' = c.external_id
                          AND (v.normalized->>'checked_in_at')::timestamptz >= $6::timestamptz)
          AND NOT EXISTS (SELECT 1 FROM ${STAGING} k WHERE k.batch_id = $1::uuid AND k.file = 'credit_balances'
                          AND k.normalized->>'customer_id' = c.external_id AND (k.normalized->>'balance')::bigint > 0)
       ) AS "anonymisedFirstNight",
       -- A booking the final load found played and unpaid is a debt, as for a native one (design §5.3).
       (SELECT count(DISTINCT r.normalized->>'customer_id')::int FROM ${STAGING} r
        WHERE r.batch_id = $1::uuid AND ${LOADS}
          AND ((r.file = 'debts' AND (r.normalized->>'amount')::int > 0 AND (r.normalized->>'due_at')::timestamptz <= $2::timestamptz)
               OR (r.file = 'bookings' AND r.plan = 'update' AND r.normalized->>'status' = 'played'
                   AND (r.normalized->>'amount')::int > coalesce((r.normalized->>'paid_amount')::int, 0)))
       ) AS "refusedForDebt",
       (SELECT coalesce(sum(people * (people - 1) / 2), 0)::int FROM phones WHERE people > 1) AS "samePhonePairs",
       (SELECT count(*)::int FROM customer c
        WHERE c.normalized->>'email' IS NULL AND c.normalized->>'anonymised_at' IS NULL
          AND c.normalized->>'_duplicate_of' IS NULL) AS "noEmail"`,
    batchId,
    cutoverAt.toISOString(),
    reminderEnd.toISOString(),
    lead,
    noticeEnd,
    cutoff.toISOString(),
    noticeFrom,
  )
  if (!row) throw new Error('The after go-live counts answered no row.')
  return row
}

/** Data migration design §6: everything the six sheets say, read once the row, cross-row and plan passes are done. */
export const checkSummary = async (tx: TenantTx, input: SummaryInput): Promise<ReportModel> => ({
  entities: await entityLines(tx, input),
  problems: await locatedProblems(tx, input),
  money: await moneyLines(tx, input),
  afterGoLive: await afterGoLive(tx, input),
  erasedCount: input.erasedCount,
})
