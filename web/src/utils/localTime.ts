import { dateLocale } from 'src/components/date/dayjs'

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
