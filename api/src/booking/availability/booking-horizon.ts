import { addDays, LocalDate } from '../../catalogue/availability/local-time'

/** What one membership adds to the horizon: copied at sale, and only up to its own end (the date of play counts). */
export interface MembershipHorizon {
  horizonDays: number
  endsOn: LocalDate
}

/**
 * MEM-1 (passes design §2.3): the last date a customer can book. The later of today + the activity's horizon and, per
 * membership, `min(today + horizonDays, endsOn)`. It applies to every activity and only widens; a guest has no
 * memberships and gets the activity's value.
 */
export function effectiveLastDate(
  today: LocalDate,
  activityHorizonDays: number,
  memberships: readonly MembershipHorizon[],
): LocalDate {
  let last = addDays(today, activityHorizonDays)
  for (const { horizonDays, endsOn } of memberships) {
    const until = addDays(today, horizonDays)
    const reach = until < endsOn ? until : endsOn
    if (reach > last) last = reach
  }
  return last
}
