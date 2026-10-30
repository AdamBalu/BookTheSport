import { dateLocale } from 'src/components/date/dayjs'

// "1. 11. 2026" for an instant, on the calendar of the centre's time zone.
export const formatCalendarDate = (iso: string, timeZone: string, language: string) =>
  new Intl.DateTimeFormat(dateLocale(language), { day: 'numeric', month: 'numeric', year: 'numeric', timeZone }).format(
    new Date(iso),
  )

// "08:00" for an instant, on the clock of the centre's time zone (two-digit hours, as the backup list draws them).
export const formatClockTime = (iso: string, timeZone: string, language: string) =>
  new Intl.DateTimeFormat(dateLocale(language), { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))
