import { HttpStatus } from '@nestjs/common'

import { Currency } from '../../../generated/prisma'
import { addDays, LocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { isVatRateOf } from '../vat-rates'

/** Bands are whole quarter-hours of the local day (design §2.4, the `pricing_price_row_band` CHECK). */
const BAND_STEP = 15
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

interface BandBody {
  weekdays: readonly number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
}

interface RowBody extends BandBody {
  cells: readonly { groupId: string }[]
}

/** What the rules read of a price-list body: the save DTO, or an importer's row (XC-27: imports land as drafts). */
export interface PriceListBody {
  validFrom: string
  validTo: string | null
  vatRateBp: number
  rows: readonly BandBody[]
  surcharges: readonly {
    weekdays: readonly number[]
    publicHoliday: boolean
    fromMinute: number
    toMinute: number
  }[]
}

export interface PriceListRuleContext {
  /** The centre's: a list's VAT rate is one of its curated rates (ADR-0043 draft). */
  currency: Currency
}

const badRequest = (code: ErrorCodeEnum, message: string, details?: number[]) =>
  new AppException(HttpStatus.BAD_REQUEST, code, message, details?.map(String))

/** Distinct and ascending: the CHECK accepts `{1,1}` and `{3,1}`, the service does not (`weekdays int[]`, §2.4). */
const ascendingDistinct = (weekdays: readonly number[]): boolean =>
  weekdays.every((weekday, index) => index === 0 || weekday > (weekdays[index - 1] ?? weekday))

const validBand = (row: BandBody): boolean =>
  ascendingDistinct(row.weekdays) &&
  (row.weekdays.length > 0 || row.publicHoliday) &&
  row.startMinute < row.endMinute &&
  row.startMinute % BAND_STEP === 0 &&
  row.endMinute % BAND_STEP === 0

/** Like a band: whole quarter-hours (T4 review: the G5 dialog draws whole times such as 19:00–22:00). */
const validSurchargeWindow = (surcharge: PriceListBody['surcharges'][number]): boolean =>
  (surcharge.weekdays.length > 0 || surcharge.publicHoliday) &&
  ascendingDistinct(surcharge.weekdays) &&
  surcharge.fromMinute < surcharge.toMinute &&
  surcharge.fromMinute % BAND_STEP === 0 &&
  surcharge.toMinute % BAND_STEP === 0

/** The first pair of rows whose bands overlap on a weekday or both on public holidays, as row indexes; else null. */
function overlappingRows(rows: readonly BandBody[]): [number, number] | null {
  const days: ((row: BandBody) => boolean)[] = [
    ...WEEKDAYS.map((weekday) => (row: BandBody) => row.weekdays.includes(weekday)),
    (row: BandBody) => row.publicHoliday,
  ]
  for (const onDay of days) {
    const bands = rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => onDay(row))
      .sort((a, b) => a.row.startMinute - b.row.startMinute)
    for (let i = 1; i < bands.length; i++) {
      const previous = bands[i - 1]
      const current = bands[i]
      if (previous && current && current.row.startMinute < previous.row.endMinute) {
        return [Math.min(previous.index, current.index), Math.max(previous.index, current.index)]
      }
    }
  }
  return null
}

/**
 * The body rules of a price list (design §2.3, §2.4, §5), pure: the service and the importer run them before any
 * write. The list's window ends on or after it starts; the VAT rate is the currency's; every row is a day set of
 * ascending distinct weekdays and/or public holidays × a band of whole quarter-hours, and no two bands overlap on a
 * weekday or on public holidays (gaps are allowed and unpriced); every surcharge names ascending distinct weekdays
 * and/or public holidays and a window of whole quarter-hours that starts before it ends.
 */
export function validatePriceListBody(body: PriceListBody, ctx: PriceListRuleContext): void {
  if (body.validTo !== null && body.validTo < body.validFrom) {
    throw badRequest(ErrorCodeEnum.INVALID_TIME_WINDOW, 'The price list must end on or after the day it starts.')
  }
  if (!isVatRateOf(ctx.currency, body.vatRateBp)) {
    throw badRequest(ErrorCodeEnum.INVALID_VAT_RATE, 'The VAT rate must be one of the rates of the centre currency.')
  }
  const invalidRows = body.rows.flatMap((row, index) => (validBand(row) ? [] : [index]))
  if (invalidRows.length > 0) {
    throw badRequest(
      ErrorCodeEnum.INVALID_PRICE_BAND,
      'Every row needs ascending distinct weekdays or public holidays, and a band of whole quarter-hours that starts before it ends.',
      invalidRows,
    )
  }
  const overlap = overlappingRows(body.rows)
  if (overlap !== null) {
    throw badRequest(ErrorCodeEnum.PRICE_ROWS_OVERLAP, 'Two rows of the price list overlap on the same day.', overlap)
  }
  const invalidSurcharges = body.surcharges.flatMap((surcharge, index) =>
    validSurchargeWindow(surcharge) ? [] : [index],
  )
  if (invalidSurcharges.length > 0) {
    throw badRequest(
      ErrorCodeEnum.INVALID_TIME_WINDOW,
      'Every surcharge needs ascending distinct weekdays or public holidays, and a window of whole quarter-hours that starts before it ends.',
      invalidSurcharges,
    )
  }
}

/**
 * Publish completeness (design §2.3): at least one row, and every row prices the default group. The indexes of the
 * rows without a default cell, in the order given (the service passes `PriceListDto.rows`, day-set order: 400
 * PRICE_LIST_INCOMPLETE `details`); the caller refuses an empty list itself.
 */
export function incompleteRows(rows: readonly RowBody[], defaultGroupId: string): number[] {
  return rows.flatMap((row, index) => (row.cells.some((cell) => cell.groupId === defaultGroupId) ? [] : [index]))
}

/** A list's dates and filter, as the supersede rule compares a draft with the published list it replaces. */
export interface SupersedeSide {
  validFrom: LocalDate
  /** null = open-ended. */
  validTo: LocalDate | null
  surfaceFilter: string | null
  indoorFilter: boolean | null
}

/**
 * The supersede rule (orchestrator decision, T4 review): a successor covers its predecessor's tail without a gap. It
 * keeps the predecessor's filter (else `["filter_changed"]`) and ends no earlier than it (an open end counts as
 * infinity; else `["ends_early", <first uncovered date>, <predecessor's end or "open">]`). Null: the publish may
 * proceed. A temporary price is a separate list, not a superseding one.
 */
export function supersedeProblem(predecessor: SupersedeSide, successor: SupersedeSide): string[] | null {
  if (predecessor.surfaceFilter !== successor.surfaceFilter || predecessor.indoorFilter !== successor.indoorFilter) {
    return ['filter_changed']
  }
  if (successor.validTo === null) return null
  if (predecessor.validTo !== null && successor.validTo >= predecessor.validTo) return null
  return ['ends_early', addDays(successor.validTo, 1), predecessor.validTo ?? 'open']
}
