/**
 * The sold-out day's alternatives (customer-booking design §2.11, BKG-15). Pure (depcruise `booking-free-time-pure`);
 * the service computes them only when the chosen day is `sold_out`.
 */
import { addDays, daysBetween, LocalDate } from '../../catalogue/availability/local-time'
import { freeStartsOf, FreeTimeDay, slotAt } from './free-time'

const PER_DAY = 2
const NEAREST_TOTAL = 3
const FIRST_STARTS = 4

export interface NearestStart {
  date: LocalDate
  startMinute: number
  startsAt: Date
  /** The assigned court: the first free one in display order. */
  resourceId: string
}

/**
 * Free starts for `minutes` on the days nearest to `chosen` within the bookable window: days by distance, the earlier
 * one first on a tie; per day at most 2 in time order; 3 in total.
 */
export function nearestStartsOf(
  chosen: LocalDate,
  days: readonly FreeTimeDay[],
  { minutes, from, to }: { minutes: number; from: LocalDate; to: LocalDate },
): NearestStart[] {
  const byDate = new Map(days.map((day) => [day.date, day]))
  const reach = Math.max(daysBetween(from, chosen), daysBetween(chosen, to))
  const nearest: NearestStart[] = []
  for (let distance = 0; distance <= reach && nearest.length < NEAREST_TOTAL; distance++) {
    const dates = distance === 0 ? [chosen] : [addDays(chosen, -distance), addDays(chosen, distance)]
    for (const date of dates) {
      const day = byDate.get(date)
      if (!day || date < from || date > to) continue
      for (const start of freeStartsOf(day, minutes).slice(0, PER_DAY)) {
        if (nearest.length === NEAREST_TOTAL) break
        const slot = slotAt(day, start.index)
        const [resourceId = ''] = start.resourceIds
        nearest.push({ date, startMinute: slot.startMinute, startsAt: slot.startsAt, resourceId })
      }
    }
  }
  return nearest
}

/** Another activity's space on the day: its free count and its first 4 free start minutes (shortest offered length). */
export function spaceOf(day: FreeTimeDay, minutes: number): { freeCount: number; firstStartMinutes: number[] } {
  const starts = freeStartsOf(day, minutes)
  return {
    freeCount: starts.length,
    firstStartMinutes: starts.slice(0, FIRST_STARTS).map((start) => slotAt(day, start.index).startMinute),
  }
}
