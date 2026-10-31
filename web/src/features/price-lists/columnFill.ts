import { z } from 'zod'

import { MINOR_PER_MAJOR, moneyInput, parseMoney } from 'src/utils/money'

import type { RowValues } from './priceList.schema'

const WHOLE_PERCENT = 100

export const columnFillSchema = z.object({
  percent: z.string().refine((text) => {
    const percent = Number(text)
    return /^\d+$/.test(text) && percent >= 1 && percent <= WHOLE_PERCENT
  }, 'priceLists.fill.percentInvalid'),
})
export type ColumnFillValues = z.infer<typeof columnFillSchema>

// A price less the percentage, rounded to the currency's whole unit (300 at −27 % is 219).
export const discountedPrice = (minor: number, percent: number) =>
  Math.round((minor * (WHOLE_PERCENT - percent)) / (WHOLE_PERCENT * MINOR_PER_MAJOR)) * MINOR_PER_MAJOR

const sourcePrice = (row: RowValues, sourceId: string) => parseMoney(row.cells[sourceId] ?? '')

// What a fill would touch: the rows that have a source price, and how many of them already have a price to replace.
export const columnFillReach = (rows: readonly RowValues[], sourceId: string, groupId: string) => {
  const reached = rows.filter((row) => sourcePrice(row, sourceId) !== null)
  return {
    rows: reached.length,
    replaced: reached.filter((row) => (row.cells[groupId] ?? '').trim() !== '').length,
  }
}

// The column's cells as ordinary typed prices; a row without a source price stays as it is.
export const fillColumn = (
  rows: readonly RowValues[],
  fill: { sourceId: string; groupId: string; percent: number; locale: string },
): RowValues[] =>
  rows.map((row) => {
    const source = sourcePrice(row, fill.sourceId)
    if (source === null) return row
    const price = moneyInput(discountedPrice(source, fill.percent), fill.locale)
    return { ...row, cells: { ...row.cells, [fill.groupId]: price } }
  })
