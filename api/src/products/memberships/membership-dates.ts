import { addDays, addMonths, daysBetween, LocalDate } from '../../catalogue/availability/local-time'

const AVERAGE_MONTH_DAYS = 30.44

/**
 * One period from `from`, last day included: the same day `months` on, less a day, clamped to the month's end. 1 March + 1
 * month ends 31 March; 31 January + 1 month ends on February's last day, and the next period starts on 1 March.
 */
export function periodEnd(from: LocalDate, months: number): LocalDate {
  const sameDay = addMonths(from, months)
  return sameDay.slice(8) === from.slice(8) ? addDays(sameDay, -1) : sameDay
}

/**
 * A membership's dates (passes design §2.3), centre-local. It starts on `from` (today, or the day the buyer chose), or
 * the day after the group's latest live row ends, whichever is later: buying early extends without an overlap.
 */
export function membershipDates(
  from: LocalDate,
  latestEnd: LocalDate | null,
  periodMonths: number,
): { startsOn: LocalDate; endsOn: LocalDate } {
  const next = latestEnd === null ? from : addDays(latestEnd, 1)
  const startsOn = next > from ? next : from
  return { startsOn, endsOn: periodEnd(startsOn, periodMonths) }
}

/** The months a sold period spans, read from its own dates: a later edit of the product changes nothing sold (XC-26). */
export const periodMonthsOf = (startsOn: LocalDate, endsOn: LocalDate): number =>
  Math.max(1, Math.round((daysBetween(startsOn, endsOn) + 1) / AVERAGE_MONTH_DAYS))
