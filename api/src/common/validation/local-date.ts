/**
 * The one calendar-date check of the api (ADR-0037 draft): `IsLocalDate` validates the wire with it and
 * `src/catalogue/availability/local-time.ts` converts with it, so a date the boundary accepts is a date the
 * conversion understands, and the other way round.
 */
/** The years a centre's configuration and a booking may name: beyond them a date is a typo, answered 400. */
export const YEAR_MIN = 2000
export const YEAR_MAX = 2100

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

export interface CalendarDate {
  year: number
  /** UTC midnight of the date, in milliseconds. */
  ms: number
}

/**
 * A `YYYY-MM-DD` naming a real calendar day, else `'format'` (not that shape) or `'calendar'` (2026-02-30,
 * 2026-13-01, 2026-00-15). Any year 0000-9999 reads literally: 0050 is the year 50, not 1950.
 */
export function parseCalendarDate(value: string): CalendarDate | 'format' | 'calendar' {
  const match = LOCAL_DATE.exec(value)
  if (!match) return 'format'
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  // setUTCFullYear, not Date.UTC: Date.UTC reads the years 0-99 as 1900-1999.
  const wall = new Date(0)
  wall.setUTCFullYear(year, month - 1, day)
  // Date rolls an out-of-range day or month over (2026-13-01 → 2027-01-01): every part must come back unchanged.
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) return 'calendar'
  return { year, ms: wall.getTime() }
}
