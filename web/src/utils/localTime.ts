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
const DATE_TIME_PATTERN = /^(\d{1,2})\s*[./]\s*(\d{1,2})\s*[./]\s*(\d{4})\s+(\S+)$/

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

const isoOf = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

// Calendar arithmetic on a YYYY-MM-DD date; no time zone is involved.
export const addDays = (date: string, days: number) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return isoOf(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())
}

// "3. 11. 2026 7:00" (or "3/11/2026 7:00") as the centre-local date and minute the api converts; null when it is
// not a calendar day and a time.
export const parseLocalDateTime = (text: string) => {
  const match = DATE_TIME_PATTERN.exec(text.trim())
  if (!match) return null
  const [, day, month, year, time] = match
  const minute = parseMinute(time ?? '')
  const date = isoOf(Number(year), Number(month), Number(day))
  if (minute === null || addDays(date, 0) !== date) return null
  return { date, minute }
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
// 29 February is a valid season day; it reads as 28 February in a non-leap year.
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const DAY_MONTH_PATTERN = /^(\d{1,2})\s*[./]\s*(\d{1,2})\s*\.?$/

// "1. 5." for a season day stored as MMDD (501).
export const formatMmdd = (mmdd: number) => `${String(mmdd % MMDD_MONTH)}. ${String(Math.floor(mmdd / MMDD_MONTH))}.`

// "1. 5.", "1.5" or "1/5" as MMDD; null when it is not a day of the year.
export const parseMmdd = (text: string) => {
  const match = DAY_MONTH_PATTERN.exec(text.trim())
  if (!match) return null
  const day = Number(match[1])
  const month = Number(match[2])
  const days = DAYS_IN_MONTH[month - 1]
  return days !== undefined && day >= 1 && day <= days ? month * MMDD_MONTH + day : null
}
