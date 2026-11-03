import { NumberMatcher, numberMatcher } from '../../sales/billing/number-pattern'
import { TenantTx } from '../db/import-db.service'
import { addProblems, notSavedByStaff, STAGING } from './cross-row.sql'

/** A number past this can't be held by `billing_number_series.next_number`, an `int4`, so the series never reaches it. */
const NEXT_NUMBER_MAX = 2_147_483_646
/** `$1` the batch, `$2` a pattern's regular expression, `$3` the centre's zone: a year is the centre's own, as `next` reads it. */
const READ_NUMBERS = `SELECT r.seq, r.plan, regexp_match(r.normalized->>'number', $2::text) AS m,
    extract(year FROM (r.normalized->>'issued_at')::timestamptz AT TIME ZONE $3::text)::int AS issued_year
  FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.file = 'billing_documents'`

export interface SeriesAtClosing {
  pattern: string
  year: number
}

/** What a number is measured against: the centre's zone, and the year of its cutover. */
export interface NumberClock {
  timezone: string
  cutoverYear: number
}

/** `$4` is the series' year. A pattern without a year always reads as that one. */
const yearOf = ({ yearGroup }: NumberMatcher): string =>
  yearGroup === null ? '$4::int' : `(m[${String(yearGroup)}])::int`

/**
 * Review H2: a series only ever moves up, a restore keeps it and no API takes its year back, so one number moves it only if there
 * is no doubt it is this pattern's. Its digits are exactly the pattern's: `U70001234` read against `U{YYYY}{NNNNN}` is otherwise the
 * year 7000. Its year is its own document's, and not past the cutover: `U209900001` is otherwise the end of the series.
 */
const numberFits = (matcher: NumberMatcher, cutoverYear: number): string => {
  const width = `length(m[${String(matcher.numberGroup)}]) = ${String(matcher.numberWidth)}`
  if (matcher.yearGroup === null) return width
  const year = yearOf(matcher)
  return `(${width} AND ${year} = issued_year AND ${year} <= ${String(cutoverYear)})`
}

/** Design §7.6: the highest number that may move this series. Answers its year too: a later one moves the series to that year. */
export const highestNumber = async (
  tx: TenantTx,
  batchId: string,
  { pattern, year }: SeriesAtClosing,
  { timezone, cutoverYear }: NumberClock,
): Promise<{ year: number; number: string } | undefined> => {
  const matcher = numberMatcher(pattern)
  const digits = `(m[${String(matcher.numberGroup)}])::bigint`
  const [highest] = await tx.$queryRawUnsafe<{ year: number; number: string }[]>(
    `SELECT ${yearOf(matcher)} AS year, max(${digits})::text AS number
     FROM (${READ_NUMBERS}) found
     WHERE m IS NOT NULL AND ${digits} <= ${String(NEXT_NUMBER_MAX)} AND ${yearOf(matcher)} >= $4::int
       AND ${numberFits(matcher, cutoverYear)}
     GROUP BY 1 ORDER BY 1 DESC LIMIT 1`,
    batchId,
    matcher.regex,
    timezone,
    year,
  )
  return highest
}

/** What `numberSeriesStep` leaves: a file's row takes a series nobody has saved and nothing has issued from, or it is the live one. */
const seriesAtClosing = (tx: TenantTx, batchId: string): Promise<SeriesAtClosing[]> =>
  tx.$queryRawUnsafe(
    `SELECT coalesce(f.pattern, s.pattern) AS pattern, coalesce(f.year, s.year) AS year
     FROM billing_number_series s
     LEFT JOIN LATERAL (
       SELECT r.normalized->>'pattern' AS pattern, (r.normalized->>'year')::int AS year FROM ${STAGING} r
       WHERE r.batch_id = $1::uuid AND r.file = 'number_series' AND r.plan = 'adopt' AND r.target_id = s.id
         AND ${notSavedByStaff('s')} AND NOT EXISTS (SELECT 1 FROM billing_document d WHERE d.number_series_id = s.id)
       LIMIT 1) f ON true
     UNION ALL
     SELECT r.normalized->>'pattern', (r.normalized->>'year')::int FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'number_series' AND r.plan = 'create'`,
    batchId,
  )

/**
 * Review H2: a number of a series' pattern that `highestNumber` won't take, though it isn't simply behind the series: the document
 * loads with it, and the operator hears why the series stayed. An erased person's row has no line of its own (design §10.3).
 */
export const findStrayNumbers = async (tx: TenantTx, batchId: string, clock: NumberClock): Promise<void> => {
  const strays = new Set<number>()
  for (const { pattern, year } of await seriesAtClosing(tx, batchId)) {
    const matcher = numberMatcher(pattern)
    const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
      `SELECT seq FROM (${READ_NUMBERS}) found
       WHERE m IS NOT NULL AND plan IS DISTINCT FROM 'tombstoned' AND ${yearOf(matcher)} >= $4::int
         AND NOT coalesce(${numberFits(matcher, clock.cutoverYear)}, false)`,
      batchId,
      matcher.regex,
      clock.timezone,
      year,
    )
    rows.forEach(({ seq }) => strays.add(seq))
  }
  await addProblems(
    tx,
    batchId,
    'billing_document',
    [...strays].map((seq) => ({
      seq,
      problem: { code: 'DOCUMENT_NUMBER_STRAY', column: 'number', severity: 'warning' },
    })),
  )
}
