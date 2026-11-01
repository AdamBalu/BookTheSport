import { validatePriceListBody } from '../../pricing/price-lists/price-list.rules'
import { TenantTx } from '../db/import-db.service'
import { ImportCurrency, NormalizedValue } from '../format/format.types'
import { daysOf } from '../steps/price-lists'
import { addProblems, STAGING } from './cross-row.sql'

interface ListRow {
  seq: number
  external_id: string
  normalized: Record<string, NormalizedValue>
}

const validates = (rows: readonly ListRow[], currency: ImportCurrency): boolean => {
  const first = rows[0]?.normalized
  if (!first) return true
  const lines = rows.map(({ normalized }) => normalized)
  const bands = new Map<string, ReturnType<typeof daysOf> & { startMinute: number; endMinute: number }>()
  for (const line of lines.filter((candidate) => candidate.line_kind === 'price')) {
    const days = daysOf(line)
    const band = { ...days, startMinute: line.from_time as number, endMinute: line.to_time as number }
    // Prices of one band differ by group, and make one row with several cells: only the band is under the rules.
    bands.set(JSON.stringify(band), band)
  }
  try {
    validatePriceListBody(
      {
        validFrom: first.valid_from as string,
        validTo: (first.valid_to as string | undefined) ?? null,
        vatRateBp: first.vat_bp as number,
        rows: [...bands.values()],
        surcharges: lines
          .filter((line) => line.line_kind === 'surcharge')
          .map((line) => ({
            ...daysOf(line),
            fromMinute: line.from_time as number,
            toMinute: line.to_time as number,
          })),
      },
      { currency },
    )
    return true
  } catch {
    // The rule's own message names a list row's index, which the report has no use for: it points at the file's rows.
    return false
  }
}

/**
 * Design §3.4, §5.2, plan M18: the same pure rules as the price-list form, over each whole list. Class S, so a list that
 * fails stays behind with all its rows, and a row that already has a problem takes its list with it (`spreadSkips`).
 */
export const findInvalidPriceLists = async (tx: TenantTx, batchId: string, currency: ImportCurrency): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<ListRow[]>(
    `SELECT r.seq, r.external_id, r.normalized FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'price_lists' AND r.external_id IS NOT NULL AND r.plan IS NULL
       AND NOT coalesce(r.problems @> '[{"severity":"skip"}]', false)
     ORDER BY r.seq`,
    batchId,
  )
  const lists = new Map<string, ListRow[]>()
  for (const row of rows) lists.set(row.external_id, [...(lists.get(row.external_id) ?? []), row])
  const invalid = [...lists.values()].filter((list) => !validates(list, currency)).flat()
  await addProblems(
    tx,
    batchId,
    'price_list',
    invalid.map(({ seq }) => ({ seq, problem: { code: 'PRICE_LIST_INVALID', column: null, severity: 'skip' } })),
  )
}
