import { dateLocale } from 'src/components/date/dayjs'

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440

// "7:00" for a minute of the day (0–1440); 1440 is the day's end, "24:00".
export const formatMinute = (minute: number) =>
  `${String(Math.floor(minute / MINUTES_PER_HOUR))}:${String(minute % MINUTES_PER_HOUR).padStart(2, '0')}`

const wallClockFormats = new Map<string, Intl.DateTimeFormat>()

const wallClockFormat = (timeZone: string) => {
  const cached = wallClockFormats.get(timeZone)
  if (cached) return cached
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  wallClockFormats.set(timeZone, format)
  return format
}

// The centre's calendar day (YYYY-MM-DD) and minute of the day at an instant (ISO string or epoch milliseconds).
export const wallClock = (instant: string | number, timeZone: string) => {
  const parts = wallClockFormat(timeZone).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ''
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    minute: Number(part('hour')) * MINUTES_PER_HOUR + Number(part('minute')),
  }
}

// The minute an instant shows on the centre's clock on `date` (YYYY-MM-DD); a later day is `date`'s end, 1440.
export const minuteOfDay = (iso: string, timeZone: string, date: string) => {
  const clock = wallClock(iso, timeZone)
  return clock.date > date ? MINUTES_PER_DAY : clock.minute
}

const TIME_PATTERN = /^(\d{1,2})(?:[:.](\d{2}))?$/

// "7:00", "7.30" or "7" as a minute of the day; "24:00" is the day's end. Anything else is null.
export const parseMinute = (text: string) => {
  const match = TIME_PATTERN.exec(text.trim())
  if (!match) return null
  const minutes = Number(match[2] ?? 0)
  const minute = Number(match[1]) * MINUTES_PER_HOUR + minutes
  return minutes < MINUTES_PER_HOUR && minute <= MINUTES_PER_DAY ? minute : null
}

// "8" for a full hour, "8:30" otherwise (the compact "8–20" of a badge).
export const formatShortMinute = (minute: number) =>
  minute % MINUTES_PER_HOUR === 0 ? String(minute / MINUTES_PER_HOUR) : formatMinute(minute)

// YYYY-MM-DD for a calendar year, month (1–12) and day.
export const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

// Calendar arithmetic on a YYYY-MM-DD date; no time zone is involved.
export const addDays = (date: string, days: number) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return isoOf(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())
}

const MS_PER_DAY = 86_400_000

// Whole calendar days from one YYYY-MM-DD date to another; no time zone is involved.
export const daysBetween = (from: string, to: string) => {
  const utc = (date: string) => {
    const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
    return Date.UTC(year, month - 1, day)
  }
  return Math.round((utc(to) - utc(from)) / MS_PER_DAY)
}

const NOON = 12

const localDateFormat = (date: string, language: string, withYear: boolean) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const format = new Intl.DateTimeFormat(dateLocale(language), {
    day: 'numeric',
    month: 'numeric',
    ...(withYear && { year: 'numeric' }),
    timeZone: 'UTC',
  })
  return { format, at: new Date(Date.UTC(year, month - 1, day, NOON)) }
}

// "17. 11." (or "17. 11. 2026") for a YYYY-MM-DD calendar day, formatted at UTC noon so no zone moves it.
export const formatLocalDate = (date: string, language: string, withYear = false) => {
  const { format, at } = localDateFormat(date, language, withYear)
  return format.format(at)
}

// The day number as formatLocalDate writes it ("24", or "07" in English), for "24.–26. 12.".
export const formatLocalDay = (date: string, language: string) => {
  const { format, at } = localDateFormat(date, language, false)
  return format.formatToParts(at).find((part) => part.type === 'day')?.value ?? ''
}

// Today on the centre's calendar (YYYY-MM-DD): the first day a schedule, an exception or a closure may still change.
export const centreToday = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

const MMDD_MONTH = 100
// A leap year, so 29 February is a day to pick; the api reads it as 28 February in a non-leap year.
export const DAY_MONTH_YEAR = 2024

// "1. 5." for a season day stored as MMDD (501).
export const formatMmdd = (mmdd: number) => `${String(mmdd % MMDD_MONTH)}. ${String(Math.floor(mmdd / MMDD_MONTH))}.`

const twoDigits = (value: number) => String(value).padStart(2, '0')

// A yearless MMDD day as that day of DAY_MONTH_YEAR (501 → "2024-05-01"), and any YYYY-MM-DD back as MMDD.
export const mmddDate = (mmdd: number) =>
  `${String(DAY_MONTH_YEAR)}-${twoDigits(Math.floor(mmdd / MMDD_MONTH))}-${twoDigits(mmdd % MMDD_MONTH)}`

export const dateMmdd = (date: string) => Number(date.slice(5, 7)) * MMDD_MONTH + Number(date.slice(8, 10))
