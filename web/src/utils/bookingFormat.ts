import { dateLocale } from 'src/components/date/dayjs'

import { capitalize } from './capitalize'
import { formatLocalDate, formatMinute } from './localTime'

const NOON = 12

const weekdayOf = (date: string, language: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const weekday = new Intl.DateTimeFormat(dateLocale(language), { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day, NOON)),
  )
  return capitalize(weekday, language)
}

// "Čt 30. 10." for a YYYY-MM-DD day of the centre's calendar.
const formatBookingDay = (date: string, language: string) =>
  `${weekdayOf(date, language)} ${formatLocalDate(date, language)}`

// "Čt 30. 10. · 18:00–19:00": the day and the window of a booking, in the centre's minutes of the day.
export const formatBookingWhen = (date: string, startMinute: number, endMinute: number, language: string) =>
  `${formatBookingDay(date, language)} · ${formatMinute(startMinute)}–${formatMinute(endMinute)}`
