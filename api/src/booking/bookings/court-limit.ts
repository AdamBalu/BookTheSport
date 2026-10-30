/** Customer-booking design §18.2: the bounds of `CentreSettings.maxCourtsAtOnce` and `CustomerGroup.maxCourtsAtOnce`. */
export const COURT_LIMIT_MIN = 1
export const COURT_LIMIT_MAX = 8

/**
 * The caller's court limit (design §18.2, ERD Choice 51): the most permissive of the centre default and the overrides
 * of the sources the customer holds on the date of play (v1: the groups of the memberships valid that day; benefit
 * providers add theirs to the same list). It bounds both the courts of one selection and the caller's live held
 * bookings. Pure (depcruise `booking-court-limit-pure`).
 */
export function effectiveCourtLimit(centreDefault: number, overrides: readonly number[]): number {
  return Math.max(centreDefault, ...overrides)
}
