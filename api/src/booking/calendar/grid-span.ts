/**
 * The reception calendar's grid (reception-calendar design §4.2, §8.1, plan P1). Pure (depcruise
 * `reception-calendar-pure`): minutes of the local day, the span the grid draws and its slot rows. Every instant the
 * web sends back comes from a `grid` row built here (ADR-0037).
 */
import type { InstantRange, LocalDate } from '../../catalogue/availability/availability.types'
import { instantAt, localPartsOf } from '../../catalogue/availability/local-time'

const MINUTE_MS = 60_000
const DAY_MINUTES = 1440
/** The calendar's rows are half hours (BKG-17): the span is rounded out to them. */
const ROW_MINUTES = 30

/** Wall-clock minutes of the local day, 0 ≤ start < end ≤ 1440. */
export interface MinuteSpan {
  startMinute: number
  endMinute: number
}

/** One slot start of the grid: its wall-clock minute and its instant. */
export interface GridRow {
  minute: number
  startsAt: Date
}

/**
 * `range` clipped to the local `date`, as minutes of that day (1440 = the next midnight); null when outside it. Read
 * from the wall clock of its two instants only (a day answers it for every block: no instant is built here).
 */
export function minutesOf(range: InstantRange, date: LocalDate, tz: string): MinuteSpan | null {
  const start = localPartsOf(range.startsAt, tz)
  const end = localPartsOf(range.endsAt, tz)
  if (start.date > date || end.date < date || (end.date === date && end.minute === 0)) return null
  return {
    startMinute: start.date < date ? 0 : start.minute,
    endMinute: end.date > date ? DAY_MINUTES : end.minute,
  }
}

/**
 * Plan P1: the union of what is shown (the open ranges and the shown bookings), from the earliest start to the latest
 * end, rounded out to whole half hours; null when nothing is shown.
 */
export function spanOf(shown: readonly MinuteSpan[]): MinuteSpan | null {
  if (shown.length === 0) return null
  const start = Math.min(...shown.map((range) => range.startMinute))
  const end = Math.max(...shown.map((range) => range.endMinute))
  return {
    startMinute: Math.floor(start / ROW_MINUTES) * ROW_MINUTES,
    endMinute: Math.min(DAY_MINUTES, Math.ceil(end / ROW_MINUTES) * ROW_MINUTES),
  }
}

/**
 * The activity's slot starts inside `span` on `date`, on the grid from local midnight. Walked in instants, so a DST
 * day has as many rows as it has: the doubled hour of an autumn night twice (the same minutes, different instants),
 * the missing hour of a spring night not at all.
 */
export function gridOf(date: LocalDate, span: MinuteSpan | null, slotMinutes: number, tz: string): GridRow[] {
  if (span === null) return []
  const first = Math.ceil(span.startMinute / slotMinutes) * slotMinutes
  if (first >= span.endMinute) return []
  const end = instantAt(date, span.endMinute, tz).getTime()
  const step = slotMinutes * MINUTE_MS
  const rows: GridRow[] = []
  for (let at = instantAt(date, first, tz).getTime(); at + step <= end; at += step) {
    const startsAt = new Date(at)
    rows.push({ minute: localPartsOf(startsAt, tz).minute, startsAt })
  }
  return rows
}
