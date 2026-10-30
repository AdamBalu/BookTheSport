import { dateLocale } from 'src/components/date/dayjs'

import { capitalize } from './capitalize'
import { formatLocalDate, formatMinute } from './localTime'

import type { TimeUnit } from 'src/api/model'

const NOON = 12
const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440
// Below two days a threshold or a lead time reads in hours, as the policy is written ("24 h", "36 h", then "2 dny").
const DAYS_FROM = 2 * MINUTES_PER_DAY
const DAYS_PER_WEEK = 7

const noonOf = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, NOON))
}

const weekdayOf = (date: string, language: string) =>
  capitalize(
    new Intl.DateTimeFormat(dateLocale(language), { weekday: 'short', timeZone: 'UTC' }).format(noonOf(date)),
    language,
  )

// "Kurt 3 a Kurt 4".
export const formatCourtNames = (names: readonly string[], language: string) =>
  new Intl.ListFormat(language, { type: 'conjunction' }).format(names)

// 0 = Monday … 6 = Sunday, for the copy that declines a weekday ("v pátek", "Sobota je plně obsazená").
export const weekdayIndex = (date: string) => (noonOf(date).getUTCDay() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK

// "Čt" and "30" of a date chip.
export const formatChipDay = (date: string, language: string) => ({
  weekday: weekdayOf(date, language),
  day: String(noonOf(date).getUTCDate()),
})

// "Čt 30. 10." for a YYYY-MM-DD day of the centre's calendar.
export const formatBookingDay = (date: string, language: string) =>
  `${weekdayOf(date, language)} ${formatLocalDate(date, language)}`

// "Čtvrtek 30. října": the timeline's heading.
export const formatLongDay = (date: string, language: string) =>
  capitalize(
    new Intl.DateTimeFormat(dateLocale(language), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(noonOf(date)),
    language,
  )

// "18:00–19:00".
export const formatWindow = (startMinute: number, endMinute: number) =>
  `${formatMinute(startMinute)}–${formatMinute(endMinute)}`

// "Čt 30. 10. · 18:00–19:00": the day and the window of a booking, in the centre's minutes of the day.
export const formatBookingWhen = (date: string, startMinute: number, endMinute: number, language: string) =>
  `${formatBookingDay(date, language)} · ${formatWindow(startMinute, endMinute)}`

type Duration = { unit: TimeUnit; count: number }

// A cancellation tier's threshold in the largest unit it is a whole number of ("24 h", "2 dny", "90 min").
export const tierThreshold = (minutes: number): Duration => {
  if (minutes >= DAYS_FROM && minutes % MINUTES_PER_DAY === 0) return { unit: 'days', count: minutes / MINUTES_PER_DAY }
  if (minutes % MINUTES_PER_HOUR === 0) return { unit: 'hours', count: minutes / MINUTES_PER_HOUR }
  return { unit: 'minutes', count: minutes }
}

// How long before the start a cancellation is, in whole units of the largest unit reached ("10 h", "2 dny").
export const leadTime = (minutes: number): Duration => {
  const whole = Math.max(0, Math.floor(minutes))
  if (whole >= DAYS_FROM) return { unit: 'days', count: Math.floor(whole / MINUTES_PER_DAY) }
  if (whole >= MINUTES_PER_HOUR) return { unit: 'hours', count: Math.floor(whole / MINUTES_PER_HOUR) }
  return { unit: 'minutes', count: whole }
}
