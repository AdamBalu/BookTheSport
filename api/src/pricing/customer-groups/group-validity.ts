import { GroupValidityKind } from '../../../generated/prisma'
import { addDays, fromLocalDate, LocalDate, toLocalDate } from '../../catalogue/availability/local-time'

/** A group's validity rule (pricing design §2.1): the `validUntil` a new membership copies. */
export interface GroupValidityRule {
  kind: GroupValidityKind
  /** `until_date`: that date. */
  untilDate: LocalDate | null
  /** `yearly`: the next such day (MMDD, e.g. 630) on or after the grant date. */
  untilMmdd: number | null
  /** `months`: grant date + N months − 1 day. */
  months: number | null
}

const LEAP_DAY_MMDD = 229
const FEB_28_MMDD = 228

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate()
const dateOf = (year: number, month: number, day: number): LocalDate =>
  toLocalDate(new Date(Date.UTC(year, month - 1, day)))

function required<T>(value: T | null, kind: GroupValidityKind): T {
  if (value === null) throw new Error(`A ${kind} validity rule needs its parameter.`)
  return value
}

/** `date` + `months` calendar months; a day past the target month's end reads as its last day (31 Jan + 1 → 28 Feb). */
function addMonths(date: LocalDate, months: number): LocalDate {
  const start = fromLocalDate(date)
  const index = start.getUTCFullYear() * 12 + start.getUTCMonth() + months
  const [year, month] = [Math.floor(index / 12), (index % 12) + 1]
  return dateOf(year, month, Math.min(start.getUTCDate(), daysInMonth(year, month)))
}

/** The first `mmdd` on or after `date`; 0229 reads as 0228 in a non-leap year (as a resource season does). */
function nextMmddOnOrAfter(mmdd: number, date: LocalDate): LocalDate {
  const from = fromLocalDate(date)
  const candidate = (year: number) => {
    const bound = mmdd === LEAP_DAY_MMDD && !isLeapYear(year) ? FEB_28_MMDD : mmdd
    return dateOf(year, Math.floor(bound / 100), bound % 100)
  }
  const thisYear = candidate(from.getUTCFullYear())
  return thisYear >= date ? thisYear : candidate(from.getUTCFullYear() + 1)
}

/**
 * The `validUntil` a membership granted on `grantDate` copies from its group's rule (XC-26, ADR-0006): null = permanent.
 * The one implementation: customers, student-status, passes and the importer call it when they grant, and a group's
 * explicit recompute calls it for each existing member. `document` takes the expiry entered at the desk.
 */
export function defaultValidUntil(
  rule: GroupValidityRule,
  grantDate: LocalDate,
  documentExpiry: LocalDate | null = null,
): LocalDate | null {
  switch (rule.kind) {
    case GroupValidityKind.permanent:
      return null
    case GroupValidityKind.until_date:
      return required(rule.untilDate, rule.kind)
    case GroupValidityKind.yearly:
      return nextMmddOnOrAfter(required(rule.untilMmdd, rule.kind), grantDate)
    case GroupValidityKind.months:
      return addDays(addMonths(grantDate, required(rule.months, rule.kind)), -1)
    case GroupValidityKind.document:
      return required(documentExpiry, rule.kind)
  }
}
