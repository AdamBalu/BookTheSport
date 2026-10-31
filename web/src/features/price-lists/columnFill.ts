import { z } from 'zod'

import { moneyInput, parseMoney, priceRoundingStep } from 'src/utils/money'

import type { RowValues } from './priceList.schema'

const WHOLE_PERCENT = 100

export const columnFillSchema = z.object({
  percent: z.string().refine((text) => {
    const percent = Number(text)
    return /^\d+$/.test(text) && percent >= 1 && percent <= WHOLE_PERCENT
  }, 'priceLists.fill.percentInvalid'),
})
export type ColumnFillValues = z.infer<typeof columnFillSchema>

// A price less the percentage, rounded by the currency (CZK 300 at −27 % is 219, EUR 3,50 at −20 % is 2,80).
export const discountedPrice = (minor: number, percent: number, currency: string) => {
  const step = priceRoundingStep(currency)
  return Math.round((minor * (WHOLE_PERCENT - percent)) / (WHOLE_PERCENT * step)) * step
}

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
  fill: { sourceId: string; groupId: string; percent: number; currency: string; locale: string },
): RowValues[] =>
  rows.map((row) => {
    const source = sourcePrice(row, fill.sourceId)
    if (source === null) return row
    const price = moneyInput(discountedPrice(source, fill.percent, fill.currency), fill.locale)
    return { ...row, cells: { ...row.cells, [fill.groupId]: price } }
  })
