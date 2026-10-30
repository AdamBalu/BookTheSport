import { centreToday, daysBetween, formatLocalDate, formatMinute, wallClock } from './localTime'

type InstantDay = 'today' | 'yesterday' | 'tomorrow' | null

const DAY_OF_OFFSET: Record<number, InstantDay> = { 0: 'today', [-1]: 'yesterday', 1: 'tomorrow' }

// An instant on a zone's calendar and clock as the support screens write it: "dnes 9:40", "včera 14:00", or
// "10. 10. 16:20" (the year only outside the current one). `day` names a neighbouring day; the copy picks its phrase.
export const instantParts = (iso: string, timeZone: string, language: string, now = new Date()) => {
  const clock = wallClock(iso, timeZone)
  const today = centreToday(timeZone, now)
  return {
    day: DAY_OF_OFFSET[daysBetween(today, clock.date)] ?? null,
    date: formatLocalDate(clock.date, language, clock.date.slice(0, 4) !== today.slice(0, 4)),
    time: formatMinute(clock.minute),
  }
}
