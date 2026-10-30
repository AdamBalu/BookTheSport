import { dayRuns } from './dayRange'
import { formatMinute, formatShortMinute } from './localTime'

import type { TFunction } from 'i18next'

const MINUTES_PER_DAY = 1440

// A day set as the price list writes it: "Po–Pá", "Po, St, Pá", "Svátky", "So–Ne, svátky".
export const formatDaySet = (weekdays: readonly number[], publicHoliday: boolean, t: TFunction) => {
  const day = (weekday: number) => t(`pricing.weekday.${String(weekday)}`)
  const days = dayRuns(weekdays)
    .map(([from, to]) => (from === to ? day(from) : `${day(from)}–${day(to)}`))
    .join(', ')
  if (!publicHoliday) return days
  return days === '' ? t('pricing.daySet.holidays') : `${days}, ${t('pricing.daySet.andHolidays')}`
}

// A time band: "7:00–15:00", or "celý den" for the whole day.
export const formatBand = (startMinute: number, endMinute: number, t: TFunction) =>
  startMinute === 0 && endMinute === MINUTES_PER_DAY
    ? t('pricing.band.allDay')
    : `${formatMinute(startMinute)}–${formatMinute(endMinute)}`

// The compact band of a cell's name and the preview caption: "7–15".
export const shortBand = (startMinute: number, endMinute: number) =>
  `${formatShortMinute(startMinute)}–${formatShortMinute(endMinute)}`
