const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const LOCAL_INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/
const OFFSET_INSTANT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))$/
const TIME = /^(\d{2}):(\d{2})$/

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440
const MAX_OFFSET_MINUTES = 14 * MINUTES_PER_HOUR
const THIRTY_DAY_MONTHS = [4, 6, 9, 11]

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  }
  return THIRTY_DAY_MONTHS.includes(month) ? 30 : 31
}

/** `YYYY-MM-DD`, and a day the calendar has. */
export const isCalendarDate = (text: string): boolean => {
  const match = DATE.exec(text)
  if (!match) {
    return false
  }
  const [year = 0, month = 0, day = 0] = match.slice(1).map(Number)
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

const isClock = (hours: string, minutes: string, seconds = '0'): boolean =>
  Number(hours) <= 23 && Number(minutes) <= 59 && Number(seconds) <= 59

/**
 * ISO 8601 with an offset, or local `YYYY-MM-DDTHH:mm`. Shape only: whether a local time exists on a DST day depends on
 * the centre's timezone, which `check` reads (design §3.1).
 */
export const isInstant = (text: string): boolean => {
  const local = LOCAL_INSTANT.exec(text)
  if (local) {
    const [, date = '', hours = '', minutes = ''] = local
    return isCalendarDate(date) && isClock(hours, minutes)
  }
  const zoned = OFFSET_INSTANT.exec(text)
  if (!zoned) {
    return false
  }
  const [, date = '', hours = '', minutes = '', seconds, offsetHours = '0', offsetMinutes = '0'] = zoned
  const offset = Number(offsetHours) * MINUTES_PER_HOUR + Number(offsetMinutes)
  return (
    isCalendarDate(date) &&
    isClock(hours, minutes, seconds) &&
    offset <= MAX_OFFSET_MINUTES &&
    Number(offsetMinutes) < MINUTES_PER_HOUR
  )
}

/** `HH:mm` as minutes of the day, `24:00` being the end of the day; `null` when it is not a time. */
export const parseTime = (text: string): number | null => {
  const match = TIME.exec(text)
  if (!match) {
    return null
  }
  const [hours, minutes] = [Number(match[1]), Number(match[2])]
  const total = hours * MINUTES_PER_HOUR + minutes
  return minutes < MINUTES_PER_HOUR && total <= MINUTES_PER_DAY ? total : null
}

const FIRST_PRINTABLE = 0x20
const DELETE = 0x7f
const ALLOWED_CONTROLS = new Set(['\t', '\n', '\r'])

/** Control characters never belong in a cell. NUL would also fail the jsonb column staging keeps it in. */
export const hasControlCharacter = (text: string): boolean =>
  Array.from(text).some((char) => {
    const code = char.charCodeAt(0)
    return (code < FIRST_PRINTABLE && !ALLOWED_CONTROLS.has(char)) || code === DELETE
  })
