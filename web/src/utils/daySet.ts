import { formatMinute, formatShortMinute } from './localTime'

import type { TFunction } from 'i18next'

const MINUTES_PER_DAY = 1440

// Runs of consecutive ISO weekdays (1–7): [[1, 5], [7, 7]] for Po–Pá and Ne.
const runsOf = (weekdays: readonly number[]) =>
  [...weekdays]
    .sort((a, b) => a - b)
    .reduce<[number, number][]>((runs, day) => {
      const last = runs.at(-1)
      if (last?.[1] === day - 1) last[1] = day
      else runs.push([day, day])
      return runs
    }, [])

// A day set as the price list writes it: "Po–Pá", "Po, St, Pá", "Svátky", "So–Ne, svátky".
export const formatDaySet = (weekdays: readonly number[], publicHoliday: boolean, t: TFunction) => {
  const day = (weekday: number) => t(`pricing.weekday.${String(weekday)}`)
  const days = runsOf(weekdays)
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
