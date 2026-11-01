import { COURT_LIMIT_MAX, COURT_LIMIT_MIN } from '../bookings/court-limit'

/** Customer-booking design §2.5 (the `centre_settings_ranges` CHECK) and §4 (`SaveBookingRulesDto`). */
export const HOLD_MINUTES_MIN = 5
export const HOLD_MINUTES_MAX = 60
export const LATE_CANCEL_COUNT_MAX = 20
export const LATE_CANCEL_PERIOD_DAYS_MIN = 1
export const LATE_CANCEL_PERIOD_DAYS_MAX = 365
/** Also the `fixed` fee bound of the `booking_cancellation_tier_shape` CHECK. */
export const MONEY_MAX = 10_000_000
/** Notifications design §2.6 (the `centre_settings_reminder_lead` CHECK): 0 turns reminders off. */
export const REMINDER_LEAD_HOURS_MAX = 168
/** GDPR-2 (the `centre_settings_anonymise_range` CHECK). */
const ANONYMISE_MONTHS_MIN = 12
const ANONYMISE_MONTHS_MAX = 120

/**
 * BKG-7 (orchestrator's decision for T4): a rule that is on needs a deposit above 0, since every customer holds a 0
 * deposit and the rule would never block. With the count at 0 (off) the deposit is ignored and kept.
 */
export const lateCancelDepositMissing = (count: unknown, deposit: unknown): boolean =>
  Number.isInteger(count) && count !== 0 && !(typeof deposit === 'number' && deposit > 0)

/** What an importer's settings row may hold (data migration design §3.4). Absent: the centre's value stays. */
export interface BookingRuleValues {
  holdMinutes?: number
  lateCancelCount?: number
  lateCancelPeriodDays?: number
  lateCancelDepositMinor?: number
  maxCourtsAtOnce?: number
  reminderLeadHours?: number
  anonymiseAfterMonths?: number
}

const outside = (value: number | undefined, min: number, max: number): boolean =>
  value !== undefined && (value < min || value > max)

/** The court limit's bounds, also for a group's own limit (the `customer_group_max_courts_range` CHECK). */
export const outsideCourtLimit = (value: number): boolean => outside(value, COURT_LIMIT_MIN, COURT_LIMIT_MAX)

/**
 * The rules of the settings the importer writes, pure (plan M18): the fields named are the invalid ones. The DTO path holds
 * the same bounds through these constants and `lateCancelDepositMissing`, so "a deposit above 0 while the rule is on" no
 * longer lives only in a DTO (design §3.4).
 */
export function invalidBookingRules(values: BookingRuleValues): (keyof BookingRuleValues)[] {
  const invalid: (keyof BookingRuleValues)[] = []
  if (outside(values.holdMinutes, HOLD_MINUTES_MIN, HOLD_MINUTES_MAX)) invalid.push('holdMinutes')
  if (outside(values.lateCancelCount, 0, LATE_CANCEL_COUNT_MAX)) invalid.push('lateCancelCount')
  if (outside(values.lateCancelPeriodDays, LATE_CANCEL_PERIOD_DAYS_MIN, LATE_CANCEL_PERIOD_DAYS_MAX)) {
    invalid.push('lateCancelPeriodDays')
  }
  if (
    outside(values.lateCancelDepositMinor, 0, MONEY_MAX) ||
    lateCancelDepositMissing(values.lateCancelCount, values.lateCancelDepositMinor)
  ) {
    invalid.push('lateCancelDepositMinor')
  }
  if (outside(values.maxCourtsAtOnce, COURT_LIMIT_MIN, COURT_LIMIT_MAX)) invalid.push('maxCourtsAtOnce')
  if (outside(values.reminderLeadHours, 0, REMINDER_LEAD_HOURS_MAX)) invalid.push('reminderLeadHours')
  if (outside(values.anonymiseAfterMonths, ANONYMISE_MONTHS_MIN, ANONYMISE_MONTHS_MAX)) {
    invalid.push('anonymiseAfterMonths')
  }
  return invalid
}
