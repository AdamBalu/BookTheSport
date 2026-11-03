import { localYearOf } from '../../sales/billing/default-number-series'
import { highestNumber } from '../check/document-numbers'
import { TenantTx } from '../db/import-db.service'
import { advanceCustomerNumbers } from './customers'
import { StepContext } from './step.types'

interface Series {
  id: string
  pattern: string
  year: number
  next_number: number
}

/**
 * Design §7.6: every series continues above the highest number the old system printed in its pattern, or a later document would
 * fail on the unique number or, worse, print one twice. By pattern and not by kind, since the number is unique across kinds.
 * Every row of the file counts, a skipped one too, and one of a person erased before this check (`scrubErased`): the number exists
 * whether or not its document moved. A person erased since `stage` took their rows along, with the number (see the runbook).
 * Within one year of a `{YYYY}` pattern only: a series never goes back to a year it left, and it goes on to a later year it finds,
 * up to the cutover's. What isn't sure of the pattern moves nothing (`numberFits`), and `check` said so by row.
 */
const raiseSeries = async (tx: TenantTx, { batchId, cutoverAt }: StepContext): Promise<number> => {
  const [centre] = await tx.$queryRawUnsafe<{ timezone: string }[]>(`SELECT timezone FROM centre`)
  if (!centre) throw new Error('A batch names a centre that is not there.')
  const clock = { timezone: centre.timezone, cutoverYear: localYearOf(cutoverAt, centre.timezone) }
  const series = await tx.$queryRawUnsafe<Series[]>(`SELECT id, pattern, year, next_number FROM billing_number_series`)
  let raised = 0
  for (const { id, pattern, year, next_number: nextNumber } of series) {
    const highest = await highestNumber(tx, batchId, { pattern, year }, clock)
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
