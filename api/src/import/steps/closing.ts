import { numberMatcher } from '../../sales/billing/number-pattern'
import { STAGING } from '../check/cross-row.sql'
import { TenantTx } from '../db/import-db.service'
import { advanceCustomerNumbers } from './customers'
import { StepContext } from './step.types'

/** A number past this can't be held by `billing_number_series.next_number`, an `int4`, so the series never reaches it. */
const NEXT_NUMBER_MAX = 2_147_483_646

interface Series {
  id: string
  pattern: string
  year: number
  next_number: number
}

/**
 * Design §7.6: every series continues above the highest number the old system printed in its pattern, or a later document would
 * fail on the unique number or, worse, print one twice. By pattern and not by kind, since the number is unique across kinds.
 * Every row of the file counts, a skipped or an erased person's too: the number exists whether or not its document moved.
 * Within one year of a `{YYYY}` pattern only: a series never goes back to a year it left, and it goes on to a later year it finds.
 */
const raiseSeries = async (tx: TenantTx, { batchId }: StepContext): Promise<number> => {
  const series = await tx.$queryRawUnsafe<Series[]>(`SELECT id, pattern, year, next_number FROM billing_number_series`)
  let raised = 0
  for (const { id, pattern, year, next_number: nextNumber } of series) {
    const { regex, yearGroup, numberGroup } = numberMatcher(pattern)
    const yearOf = yearGroup === null ? '$3::int' : `(m[${String(yearGroup)}])::int`
    const [highest] = await tx.$queryRawUnsafe<{ year: number; number: string }[]>(
      `SELECT ${yearOf} AS year, max((m[${String(numberGroup)}])::bigint)::text AS number
       FROM (SELECT regexp_match(r.normalized->>'number', $2) AS m FROM ${STAGING} r
             WHERE r.batch_id = $1::uuid AND r.file = 'billing_documents') found
       WHERE m IS NOT NULL AND (m[${String(numberGroup)}])::bigint <= ${String(NEXT_NUMBER_MAX)} AND ${yearOf} >= $3::int
       GROUP BY 1 ORDER BY 1 DESC LIMIT 1`,
      batchId,
      regex,
      year,
    )
    if (!highest) continue
    const above = Number(highest.number) + 1
    raised += await tx.$executeRawUnsafe(
      `UPDATE billing_number_series SET year = $2::int, next_number = $3::int, updated_at = now()
       WHERE id = $1::uuid AND (year < $2::int OR next_number < $3::int)`,
      id,
      highest.year,
      highest.year > year ? above : Math.max(above, nextNumber),
    )
  }
  return raised
}

/** Design §3.3 stage F's closing row, plan P8: in `commit`'s last transaction, on a resume too. Answers the series raised. */
export const closeBatch = async (tx: TenantTx, ctx: StepContext): Promise<number> => {
  await advanceCustomerNumbers(tx, ctx.batchId)
  return raiseSeries(tx, ctx)
}
