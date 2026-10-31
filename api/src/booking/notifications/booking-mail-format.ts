import { Language } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { mailDay } from '../../notifications/mail/mail-format'

const MINUTES_PER_HOUR = 60
const DAY_MINUTES = 1440

/** "18:00"; 1440 is "24:00" (design §2.5). As the web's `formatMinute`, with no leading zero. */
const clock = (minute: number): string =>
  `${String(Math.floor(minute / MINUTES_PER_HOUR))}:${String(minute % MINUTES_PER_HOUR).padStart(2, '0')}`

interface Span {
  startsAt: Date
  endsAt: Date
}

/** A court's time: "čt 12. 11. 2026, 18:00–19:00" / "Thu 12 Nov 2026, 18:00–19:00" (ADR-0037). */
export function mailSpan({ startsAt, endsAt }: Span, timezone: string, language: Language): string {
  const start = localPartsOf(startsAt, timezone)
  const end = localPartsOf(endsAt, timezone)
  const endMinute = end.date === start.date ? end.minute : end.minute + DAY_MINUTES
  return `${mailDay(start.date, language)}, ${clock(start.minute)}–${clock(endMinute)}`
}

/** The subject's `{when}`, the start only: "čt 12. 11. 2026, 18:00". */
export function mailStart(startsAt: Date, timezone: string, language: Language): string {
  const start = localPartsOf(startsAt, timezone)
  return `${mailDay(start.date, language)}, ${clock(start.minute)}`
}
