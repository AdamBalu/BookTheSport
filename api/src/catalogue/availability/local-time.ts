/**
 * The single place that converts between centre-local configuration (dates, minutes of the day, MMDD) and instants
 * (resources-opening-hours design §2.8, ADR-0037 draft). Nothing else calls `@date-fns/tz` (depcruise
 * `local-time-only-in-catalogue`), and nothing else turns a `@db.Date` into a string or back.
 */
import { tzOffset } from '@date-fns/tz'

import { parseCalendarDate } from '../../common/validation/local-date'

/** A centre-local calendar date, `YYYY-MM-DD` (ADR-0037 draft). */
export type LocalDate = string

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
/** February 29th of a season bound reads as February 28th in a non-leap year (design §2.2). */
const LEAP_DAY_MMDD = 229
const FEB_28_MMDD = 228

/** UTC midnight of a local date, as a millisecond count: the arithmetic base of a wall-clock day. */
function wallMidnight(date: LocalDate): number {
  const parsed = parseCalendarDate(date)
  if (parsed === 'format') throw new Error(`${JSON.stringify(date)} is not a YYYY-MM-DD date.`)
  if (parsed === 'calendar') throw new Error(`${date} is not a calendar date.`)
  return parsed.ms
}

const formatWallDate = (ms: number): LocalDate => new Date(ms).toISOString().slice(0, 10)

/** The offset (minutes east of UTC) in force at `ms` in `tz`; throws on a zone the runtime does not know. */
function offsetAt(tz: string, ms: number): number {
  const offset = tzOffset(tz, new Date(ms))
  if (Number.isNaN(offset)) throw new Error(`${JSON.stringify(tz)} is not a known timezone.`)
  return offset
}

/** `instant` as the wall clock of `tz` shows it: the local date and the minute of that day (0–1439). */
export function localPartsOf(instant: Date, tz: string): { date: LocalDate; minute: number } {
  const wall = instant.getTime() + offsetAt(tz, instant.getTime()) * MINUTE_MS
  const midnight = Math.floor(wall / DAY_MS) * DAY_MS
  return { date: formatWallDate(midnight), minute: Math.floor((wall - midnight) / MINUTE_MS) }
}

/** Today's date at the centre. */
export function todayIn(tz: string, now: Date = new Date()): LocalDate {
  return localPartsOf(now, tz).date
}

/**
 * The instant of minute `minute` (0–1440; 1440 is the next day's 00:00) of the local `date` in `tz`. A local day is as
 * long as it is (23 h or 25 h on a DST change). A local time that does not exist (spring forward) resolves forward to
 * the first valid instant, the end of the gap; an ambiguous one (fall back) resolves to the earlier offset.
 */
export function instantAt(date: LocalDate, minute: number, tz: string): Date {
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440)
    throw new Error(`${String(minute)} is not a minute 0-1440.`)
  const wall = wallMidnight(date) + minute * MINUTE_MS
  // Every offset this wall time can have is in force within a day of it; a zone changes at most once a day.
  const before = offsetAt(tz, wall - DAY_MS)
  const after = offsetAt(tz, wall + DAY_MS)
  const valid = [before, after]
    .map((offset) => wall - offset * MINUTE_MS)
    .filter((ms) => ms + offsetAt(tz, ms) * MINUTE_MS === wall)
  if (valid.length > 0) return new Date(Math.min(...valid))
  // In the gap: the first instant on the later offset, found by bisection between the two candidates (minute steps).
  let low = wall - Math.max(before, after) * MINUTE_MS
  let high = wall - Math.min(before, after) * MINUTE_MS
  while (high - low > MINUTE_MS) {
    const mid = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS
    if (offsetAt(tz, mid) === after) high = mid
    else low = mid
  }
  return new Date(high)
}

/** `date` plus `n` calendar days (negative goes back). */
export function addDays(date: LocalDate, n: number): LocalDate {
  return formatWallDate(wallMidnight(date) + n * DAY_MS)
}

/**
 * `date` minus `n` calendar months. A day the target month does not have clamps to its last (31 May − 3 months = 28 or
 * 29 February).
 */
export function subtractMonths(date: LocalDate, n: number): LocalDate {
  return addMonths(date, 0 - n)
}

/** `date` plus `n` calendar months, clamped the same way (31 January + 1 month = 28 or 29 February). */
export function addMonths(date: LocalDate, n: number): LocalDate {
  const day = new Date(wallMidnight(date))
  const [year, month] = [day.getUTCFullYear(), day.getUTCMonth() + n]
  const lastOfTarget = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return formatWallDate(Date.UTC(year, month, Math.min(day.getUTCDate(), lastOfTarget)))
}

/** Calendar days from `from` to `to` (negative when `to` is earlier), by arithmetic: no list is built. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((wallMidnight(to) - wallMidnight(from)) / DAY_MS)
}

/** The local dates `from`…`to`, inclusive; empty when `from` is after `to`. Bound the span first (`daysBetween`). */
export function datesBetween(from: LocalDate, to: LocalDate): LocalDate[] {
  const dates: LocalDate[] = []
  for (let ms = wallMidnight(from), end = wallMidnight(to); ms <= end; ms += DAY_MS) dates.push(formatWallDate(ms))
  return dates
}

/** The ISO weekday of a local date: Monday = 1 … Sunday = 7. */
export function weekdayOf(date: LocalDate): number {
  return ((new Date(wallMidnight(date)).getUTCDay() + 6) % 7) + 1
}

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/**
 * Whether `date` falls in the yearly season `startMmdd`–`endMmdd` (inclusive). Both null: all year. A start after the
 * end wraps the year (e.g. 1001–0430). 0229 reads as 0228 in a non-leap year.
 */
export function isInSeason(date: LocalDate, startMmdd: number | null, endMmdd: number | null): boolean {
  if (startMmdd === null || endMmdd === null) return true
  const day = new Date(wallMidnight(date))
  const leap = isLeapYear(day.getUTCFullYear())
  const bound = (mmdd: number) => (mmdd === LEAP_DAY_MMDD && !leap ? FEB_28_MMDD : mmdd)
  const [start, end] = [bound(startMmdd), bound(endMmdd)]
  const mmdd = (day.getUTCMonth() + 1) * 100 + day.getUTCDate()
  return start <= end ? mmdd >= start && mmdd <= end : mmdd >= start || mmdd <= end
}

/** A `@db.Date` value as Prisma returns it (UTC midnight) → its local date. */
export function toLocalDate(value: Date): LocalDate {
  return formatWallDate(value.getTime())
}

/** A local date → the `@db.Date` value Prisma writes (UTC midnight). Throws on anything but a real `YYYY-MM-DD`. */
export function fromLocalDate(date: LocalDate): Date {
  return new Date(wallMidnight(date))
}
