import { addDays, LocalDate } from '../../catalogue/availability/local-time'

/** What one membership adds to the horizon: copied at sale, and only for play inside its own dates. */
export interface MembershipHorizon {
  horizonDays: number
  startsOn: LocalDate
  endsOn: LocalDate
}

const reachOf = (today: LocalDate, { horizonDays, endsOn }: MembershipHorizon): LocalDate => {
  const until = addDays(today, horizonDays)
  return until < endsOn ? until : endsOn
}

/**
 * MEM-1 (passes design §2.3), by the date of play: within today + the activity's horizon, or inside a membership and no
 * further than today + its horizon, whether or not it has started. A court before a later start gains nothing from it,
 * so the days a customer can book may have a gap. It applies to every activity and only widens; a guest has no
 * memberships and gets the activity's value.
 */
export function withinHorizon(
  date: LocalDate,
  today: LocalDate,
  activityHorizonDays: number,
  memberships: readonly MembershipHorizon[],
): boolean {
  if (date <= addDays(today, activityHorizonDays)) return true
  return memberships.some((membership) => membership.startsOn <= date && date <= reachOf(today, membership))
}

/** The last date `withinHorizon` lets through: how far a picker runs. A membership it can't reach yet adds nothing. */
export function effectiveLastDate(
  today: LocalDate,
  activityHorizonDays: number,
  memberships: readonly MembershipHorizon[],
): LocalDate {
  let last = addDays(today, activityHorizonDays)
  for (const membership of memberships) {
    const reach = reachOf(today, membership)
    if (membership.startsOn <= reach && reach > last) last = reach
  }
  return last
}
