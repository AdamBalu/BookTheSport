import { capitalize } from 'src/utils/capitalize'

import { dateLocale, type Dayjs } from './dayjs'

const NOON = 12

// Calendar days are wall-clock dates; formatting them at UTC noon keeps every locale on the same day.
const asCalendarDate = (day: Dayjs) => new Date(Date.UTC(day.year(), day.month(), day.date(), NOON))

// Building an Intl.DateTimeFormat costs far more than formatting with one, and a calendar formats each day it shows.
const formats = new Map<string, Intl.DateTimeFormat>()

const format = (locale: string, options: Intl.DateTimeFormatOptions) => {
  const key = `${locale} ${JSON.stringify(options)}`
  const formatter = formats.get(key) ?? new Intl.DateTimeFormat(dateLocale(locale), { ...options, timeZone: 'UTC' })
  formats.set(key, formatter)
  return (day: Dayjs) => formatter.format(asCalendarDate(day))
}

export const isoDate = (day: Dayjs) => day.format('YYYY-MM-DD')

export const formatMonth = (day: Dayjs, locale: string) =>
  capitalize(format(locale, { month: 'long', year: 'numeric' })(day))

export const formatMonthName = (day: Dayjs, locale: string) => capitalize(format(locale, { month: 'long' })(day))

export const formatWeekday = (day: Dayjs, locale: string) => capitalize(format(locale, { weekday: 'short' })(day))

export const formatDayLabel = (day: Dayjs, locale: string) => format(locale, { day: 'numeric', month: 'long' })(day)

export const formatDayWithWeekday = (day: Dayjs, locale: string) =>
  format(locale, { weekday: 'long', day: 'numeric', month: 'numeric' })(day)

export const formatDate = (day: Dayjs, locale: string) =>
  format(locale, { day: 'numeric', month: 'numeric', year: 'numeric' })(day)

export const formatWeekdayName = (day: Dayjs, locale: string) => capitalize(format(locale, { weekday: 'long' })(day))

export const formatDayOfMonth = (day: Dayjs, locale: string) => format(locale, { day: 'numeric' })(day)

export const formatDayMonth = (day: Dayjs, locale: string) => format(locale, { day: 'numeric', month: 'numeric' })(day)
