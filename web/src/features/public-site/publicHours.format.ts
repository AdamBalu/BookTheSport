import { formatDayMonth, formatDayOfMonth, formatWeekday, formatWeekdayName } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { formatMinute, minuteOfDay } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type { InstantRangeDto, MinuteRangeDto, PublicOpeningExceptionDto } from 'src/api/model'

const A_MONDAY = '2024-01-01'
const DAYS_PER_WEEK = 7

export const isOpenAt = (ranges: InstantRangeDto[], now: number) =>
  ranges.some(({ startsAt, endsAt }) => Date.parse(startsAt) <= now && now < Date.parse(endsAt))

// ISO weekday 1–7 (Monday first) of a YYYY-MM-DD calendar day.
export const isoWeekday = (date: string) => ((dayjs(date).day() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK) + 1

export const weekdayName = (weekday: number, language: string) =>
  formatWeekdayName(dayjs(A_MONDAY).add(weekday - 1, 'day'), language)

export const formatMinuteRanges = (ranges: MinuteRangeDto[], t: TFunction) =>
  ranges
    .map(({ opensMinute, closesMinute }) =>
      t('publicHome.hours.range', { from: formatMinute(opensMinute), to: formatMinute(closesMinute) }),
    )
    .join(t('publicHome.hours.rangeSeparator'))

// Today's instants on the centre's clock; the api sends exact instants, the web only formats them.
export const formatTodayRanges = (ranges: InstantRangeDto[], timeZone: string, date: string, t: TFunction) =>
  formatMinuteRanges(
    ranges.map(({ startsAt, endsAt }) => ({
      opensMinute: minuteOfDay(startsAt, timeZone, date),
      closesMinute: minuteOfDay(endsAt, timeZone, date),
    })),
    t,
  )

// "Po 17. 11." for one day, "24.–26. 12." within a month, "30. 12.–2. 1." across months.
export const formatExceptionDates = (
  { dateFrom, dateTo }: PublicOpeningExceptionDto,
  language: string,
  t: TFunction,
) => {
  const from = dayjs(dateFrom)
  const to = dayjs(dateTo)
  if (dateFrom === dateTo) return `${formatWeekday(from, language)} ${formatDayMonth(from, language)}`
  const start = from.isSame(to, 'month') ? formatDayOfMonth(from, language) : formatDayMonth(from, language)
  return t('publicHome.hours.range', { from: start, to: formatDayMonth(to, language) })
}
