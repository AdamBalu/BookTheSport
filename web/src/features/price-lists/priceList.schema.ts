import { z } from 'zod'

import {
  priceListsCreateBodyNameMax,
  priceListsCreateBodyRowsItemCellsItemAmountMinorMax,
  PriceListsReplaceBody,
} from 'src/api/zod/price-lists/price-lists.zod'
import { amountIssue, moneyInput, parseMoney } from 'src/utils/money'
import { plainName } from 'src/utils/plainText'

import type { FieldErrors } from 'react-hook-form'
import type { CourtSurface, PriceListDto, SavePriceListDto } from 'src/api/model'

const ROW = PriceListsReplaceBody.shape.rows.element
const SURCHARGE = PriceListsReplaceBody.shape.surcharges.element

// A cell is typed in the centre currency; empty = that group pays the default price ("—").
const priceText = z.string().superRefine((text, context) => {
  const issue = amountIssue(text, priceListsCreateBodyRowsItemCellsItemAmountMinorMax)
  if (issue === 'malformed') context.addIssue({ code: 'custom', message: 'priceLists.grid.priceInvalid' })
  if (issue === 'tooLarge') context.addIssue({ code: 'custom', message: 'priceLists.grid.priceTooLarge' })
})

const ANY = 'any'
export const INDOOR_CHOICES = [ANY, 'indoor', 'outdoor'] as const
export type IndoorChoice = (typeof INDOOR_CHOICES)[number]

// The price-list form: the whole SavePriceListDto, the cells as typed per group id, rows and surcharges keyed.
export const priceListSchema = z
  .object({
    name: plainName(priceListsCreateBodyNameMax),
    validFrom: z.string(),
    validTo: z.string(),
    vatRateBp: z.string(),
    unit: PriceListsReplaceBody.shape.unit,
    indoor: z.enum(INDOOR_CHOICES),
    surface: z.string(),
    rows: z.array(
      ROW.omit({ cells: true }).extend({ key: z.string(), cells: z.record(z.string(), priceText.optional()) }),
    ),
    surcharges: z.array(SURCHARGE.extend({ key: z.string() })),
  })
  .superRefine((values, context) => {
    if (values.validTo !== '' && values.validTo < values.validFrom) {
      context.addIssue({ code: 'custom', path: ['validTo'], message: 'priceLists.header.validToBeforeFrom' })
    }
  })
export type PriceListValues = z.input<typeof priceListSchema>
export type RowValues = PriceListValues['rows'][number]
export type SurchargeValues = PriceListValues['surcharges'][number]

// The grid's one message: what is wrong with its cells, each kind of problem once.
export const priceProblems = (rows: FieldErrors<PriceListValues>['rows']) => {
  const cells = Array.isArray(rows) ? (rows as (FieldErrors<RowValues> | undefined)[]) : []
  const keys = cells.flatMap((row) => Object.values(row?.cells ?? {}).map((cell) => cell?.message))
  const problems = [...new Set(keys.filter((key) => typeof key === 'string'))]
  return problems.length > 0 ? problems : ['priceLists.grid.priceInvalid']
}

export const indoorChoice = (indoor: boolean | null): IndoorChoice =>
  indoor === null ? ANY : indoor ? 'indoor' : 'outdoor'
export const indoorValue = (choice: string) => (choice === ANY ? null : choice === 'indoor')
export const surfaceChoice = (surface: CourtSurface | null) => surface ?? ANY
export const surfaceValue = (choice: string) => (choice === ANY ? null : (choice as CourtSurface))

// Day-set order, as the api answers rows: weekday lists lexicographically, holiday-only rows last, then the start.
const compareDays = (a: readonly number[], b: readonly number[]) => {
  if (a.length === 0 || b.length === 0) return Number(a.length === 0) - Number(b.length === 0)
  const index = a.findIndex((day, at) => day !== b[at])
  if (index === -1) return a.length - b.length
  return (a[index] ?? 0) - (b[index] ?? 0)
}
export const sortRows = <R extends Pick<RowValues, 'weekdays' | 'publicHoliday' | 'startMinute'>>(rows: R[]) =>
  [...rows].sort(
    (a, b) =>
      compareDays(a.weekdays, b.weekdays) ||
      Number(a.publicHoliday) - Number(b.publicHoliday) ||
      a.startMinute - b.startMinute,
  )

// Every column's cell is in the form from the start ("" = the default price), so a clean list is never dirty.
export const toPriceListValues = (
  list: PriceListDto,
  locale: string,
  columnIds: readonly string[],
): PriceListValues => ({
  name: list.name,
  validFrom: list.validFrom,
  validTo: list.validTo ?? '',
  vatRateBp: String(list.vatRateBp),
  unit: list.unit,
  indoor: indoorChoice(list.indoorFilter),
  surface: surfaceChoice(list.surfaceFilter),
  rows: list.rows.map(({ id, cells, ...row }) => ({
    ...row,
    key: id,
    cells: Object.fromEntries<string>([
      ...columnIds.map((groupId): [string, string] => [groupId, '']),
      ...cells.map((cell): [string, string] => [cell.groupId, moneyInput(cell.amountMinor, locale)]),
    ]),
  })),
  surcharges: list.surcharges.map(({ id, ...surcharge }) => ({ ...surcharge, key: String(id) })),
})

// The body the form describes; `validFrom` is the one on screen (a superseding draft's may differ from the field).
export const priceListBody = (values: PriceListValues, validFrom: string): SavePriceListDto => ({
  name: values.name.normalize('NFC').trim(),
  validFrom,
  validTo: values.validTo === '' ? null : values.validTo,
  unit: values.unit,
  vatRateBp: Number(values.vatRateBp),
  surfaceFilter: surfaceValue(values.surface),
  indoorFilter: indoorValue(values.indoor),
  rows: values.rows.map(({ key: _key, cells, ...row }) => ({
    ...row,
    cells: Object.entries(cells).flatMap(([groupId, text]) => {
      const amountMinor = text === undefined || text.trim() === '' ? null : parseMoney(text)
      return amountMinor === null ? [] : [{ groupId, amountMinor }]
    }),
  })),
  surcharges: values.surcharges.map(({ key: _key, ...surcharge }) => surcharge),
})

// Rows without a default-group price: publish refuses them (PRICE_LIST_INCOMPLETE); a list needs one row at least.
export const incompleteRows = (values: PriceListValues, defaultGroupId: string) =>
  values.rows.flatMap((row, index) => ((row.cells[defaultGroupId] ?? '').trim() === '' ? [index] : []))
