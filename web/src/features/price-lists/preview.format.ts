import { formatDaySet, shortBand } from 'src/utils/daySet'
import { addDays, formatLocalDate, formatMinute } from 'src/utils/localTime'

import { formatVatRate } from './priceLists.format'

import type { TFunction } from 'i18next'
import type { PricePreviewDto } from 'src/api/model'

const SEPARATOR = ' · '
// A preview date is looked for this many days ahead before falling back to the first valid day.
const SEARCH_DAYS = 14

export type Slot = { date: string; startMinute: number; minutes: number; resourceId: string }

// The ISO weekday (1 = Monday) of a YYYY-MM-DD calendar day.
const isoWeekday = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7) + 1
}

// The default Termín: the next day in the list's validity on one of the first band's weekdays.
export const defaultDate = (today: string, validFrom: string, validTo: string, weekdays: readonly number[]) => {
  const first = validFrom > today ? validFrom : addDays(today, 1)
  const days = Array.from({ length: SEARCH_DAYS }, (_, index) => addDays(first, index))
  const fits = (date: string) => validTo === '' || date <= validTo
  return days.find((date) => fits(date) && (weekdays.length === 0 || weekdays.includes(isoWeekday(date)))) ?? first
}

// "Út 3. 11. · 9:00–10:00 · Kurt 2".
export const slotText = (slot: Slot, court: string, locale: string, t: TFunction) =>
  [
    `${t(`pricing.weekday.${String(isoWeekday(slot.date))}`)} ${formatLocalDate(slot.date, locale)}`,
    `${formatMinute(slot.startMinute)}–${formatMinute(slot.startMinute + slot.minutes)}`,
    court,
  ]
    .filter(Boolean)
    .join(SEPARATOR)

// "60 min · pásmo Po–Pá 7–15 · příplatek Osvětlení 50 Kč · v tom DPH 21 %".
export const previewCaption = (
  preview: PricePreviewDto,
  minutes: number,
  money: (minor: number) => string,
  locale: string,
  t: TFunction,
) => {
  const bands = [
    ...new Set(
      preview.lines.flatMap((line) =>
        line.kind === 'court_time'
          ? [
              `${formatDaySet(line.band.weekdays, line.band.publicHoliday, t)} ${shortBand(line.band.startMinute, line.band.endMinute)}`,
            ]
          : [],
      ),
    ),
  ]
  const surcharges = preview.lines.flatMap((line) =>
    line.kind === 'surcharge'
      ? [t('priceLists.preview.surcharge', { name: line.name, amount: money(line.amountMinor) })]
      : [],
  )
  return [
    t('priceLists.preview.minutes', { count: minutes }),
    bands.length > 0 && t('priceLists.preview.band', { count: bands.length, bands: bands.join(', ') }),
    ...surcharges,
    preview.vat.length > 0 &&
      t('priceLists.preview.vat', { rate: preview.vat.map((vat) => formatVatRate(vat.rateBp, locale)).join(', ') }),
  ]
    .filter(Boolean)
    .join(SEPARATOR)
}
