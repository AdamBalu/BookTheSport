const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440

// "7:00" for a minute of the day (0–1440); 1440 is the day's end, "24:00".
export const formatMinute = (minute: number) =>
  `${String(Math.floor(minute / MINUTES_PER_HOUR))}:${String(minute % MINUTES_PER_HOUR).padStart(2, '0')}`

// The minute an instant shows on the centre's clock on `date` (YYYY-MM-DD); a later day is `date`'s end, 1440.
export const minuteOfDay = (iso: string, timeZone: string, date: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ''
  if (`${part('year')}-${part('month')}-${part('day')}` > date) return MINUTES_PER_DAY
  return Number(part('hour')) * MINUTES_PER_HOUR + Number(part('minute'))
}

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
