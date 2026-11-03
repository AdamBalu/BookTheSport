import { invalidBookingRules, outsideCourtLimit } from '../../booking/rules/booking-rules.validate'
import { isValidPattern } from '../../sales/billing/number-pattern'
import { NormalizedValue } from '../format/format.types'

type Row = Partial<Record<string, NormalizedValue>>

/** The `catalogue_activity_*` CHECKs and the service's rule that offered lengths lie within the bounds. */
const SLOTS = [15, 30, 60]
const LONGEST_MINUTES = 480
const OFFERED_MAX = 8
const HORIZON_MAX = 365
const DEFAULT_SLOT = 60
const DEFAULT_HORIZON = 30
const MONEY_MAX = 10_000_000
const MONTHS_MAX = 60
const MARK_MAX = 3
const CARD_MINUTES_MAX = 480
const LEAP_YEAR_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const DAY_PART = 100
const SURFACE_NAME_REFUSED = /[<>\p{Cc}]/u

const isInt = (value: NormalizedValue | undefined): value is number => typeof value === 'number'

const validMonthDay = (value: NormalizedValue | undefined): boolean => {
  if (!isInt(value)) return false
  const days = LEAP_YEAR_DAYS[Math.floor(value / DAY_PART) - 1]
  return days !== undefined && value % DAY_PART >= 1 && value % DAY_PART <= days
}

/** A source need not say a length: an activity lands archived for the admin to review, so these are only a sane start. */
const fillActivity = (row: Row): void => {
  row.slot_minutes ??= DEFAULT_SLOT
  const slot = row.slot_minutes as number
  row.min_minutes ??= slot
  const min = row.min_minutes as number
  row.max_minutes ??= Math.max(min, Math.min(LONGEST_MINUTES, slot * 2))
  row.offered_minutes ??= [min]
  row.horizon_days ??= DEFAULT_HORIZON
}

const activityColumn = (row: Row): string | null => {
  fillActivity(row)
  // `catalogue_activity_racket_custom`: a preset says for itself whether it is a racket sport.
  if (row.racket === true && row._sport_preset !== undefined) return 'racket'
  const slot = row.slot_minutes as number
  const min = row.min_minutes as number
  const max = row.max_minutes as number
  const offered = row.offered_minutes as number[]
  if (!SLOTS.includes(slot)) return 'slot_minutes'
  if (min < slot || min % slot !== 0) return 'min_minutes'
  if (max % slot !== 0 || min > max || max > LONGEST_MINUTES) return 'max_minutes'
  if (offered.length < 1 || offered.length > OFFERED_MAX || offered.some((length) => length < min || length > max)) {
    return 'offered_minutes'
  }
  return (row.horizon_days as number) > HORIZON_MAX ? 'horizon_days' : null
}

/**
 * `catalogue_resource_surface_name`, and what the court's DTO refuses that a commit would not (`NO_MARKUP`, control
 * characters): the import bypasses the DTO. Its length is the format's `text(40)`, in `char_length`'s characters.
 */
const surfaceColumn = (row: Row): string | null => {
  const given = row.surface_name !== undefined
  if (given && row._surface !== 'other') return 'surface_name'
  const name = row._surface_name
  if (typeof name !== 'string' || !SURFACE_NAME_REFUSED.test(name)) return null
  return given ? 'surface_name' : 'surface'
}

const resourceColumn = (row: Row): string | null => {
  const surface = surfaceColumn(row)
  if (surface) return surface
  const { season_start: start, season_end: end } = row
  if (start === undefined && end === undefined) return null
  if (!validMonthDay(start)) return 'season_start'
  return validMonthDay(end) ? null : 'season_end'
}

const VALIDITY_NEEDS: Readonly<Record<string, string | null>> = {
  permanent: null,
  until_date: 'valid_until_date',
  yearly: 'valid_until_month_day',
  months: 'validity_months',
  document: null,
}

const groupColumn = (row: Row): string | null => {
  const joinRule = (row.join_rule as string | undefined) ?? 'manual'
  const validity = (row.validity_kind as string | undefined) ?? 'permanent'
  // A centre has one default group, made with the centre. A file's own "everyone" maps onto it by name, or not at all.
  if (joinRule === 'automatic') return 'join_rule'
  if (validity === 'document' && joinRule !== 'desk_verified') return 'validity_kind'
  const needed = VALIDITY_NEEDS[validity] ?? null
  for (const column of ['valid_until_date', 'valid_until_month_day', 'validity_months']) {
    if ((row[column] !== undefined) !== (column === needed)) return column
  }
  if (validity === 'yearly' && !validMonthDay(row.valid_until_month_day)) return 'valid_until_month_day'
  if (isInt(row.validity_months) && row.validity_months > MONTHS_MAX) return 'validity_months'
  const courts = row.max_courts_at_once
  return isInt(courts) && outsideCourtLimit(courts) ? 'max_courts_at_once' : null
}

const hoursColumn = (row: Row): string | null =>
  isInt(row.opens_at) && isInt(row.closes_at) && row.opens_at >= row.closes_at ? 'closes_at' : null

const exceptionColumn = (row: Row): string | null => {
  const kind = row.kind
  const opens = row.opens_at
  const closes = row.closes_at
  const from = row.date_from
  const to = row.date_to
  if (typeof from === 'string' && typeof to === 'string' && from > to) return 'date_to'
  if ((opens === undefined) !== (closes === undefined)) return 'closes_at'
  if (kind === 'closed_day' && opens !== undefined) return 'opens_at'
  if (kind === 'changed_hours' && opens === undefined) return 'opens_at'
  if (kind === 'public_holiday' && row.resource_id !== undefined) return 'resource_id'
  return hoursColumn(row)
}

const closureColumn = (row: Row): string | null =>
  typeof row.starts_at === 'string' &&
  typeof row.ends_at === 'string' &&
  new Date(row.starts_at) >= new Date(row.ends_at)
    ? 'ends_at'
    : null

const settingsColumn = (row: Row): string | null => {
  const asNumber = (value: NormalizedValue | undefined): number | undefined => (isInt(value) ? value : undefined)
  const [first] = invalidBookingRules({
    ...(asNumber(row.hold_minutes) === undefined ? {} : { holdMinutes: asNumber(row.hold_minutes) }),
    ...(asNumber(row.late_cancel_limit_count) === undefined
      ? {}
      : { lateCancelCount: asNumber(row.late_cancel_limit_count) }),
    ...(asNumber(row.late_cancel_period_days) === undefined
      ? {}
      : { lateCancelPeriodDays: asNumber(row.late_cancel_period_days) }),
    ...(asNumber(row.late_cancel_deposit) === undefined
      ? {}
      : { lateCancelDepositMinor: asNumber(row.late_cancel_deposit) }),
    ...(asNumber(row.max_courts_at_once) === undefined ? {} : { maxCourtsAtOnce: asNumber(row.max_courts_at_once) }),
    ...(asNumber(row.reminder_lead_hours) === undefined
      ? {}
      : { reminderLeadHours: asNumber(row.reminder_lead_hours) }),
    ...(asNumber(row.anonymise_after_months) === undefined
      ? {}
      : { anonymiseAfterMonths: asNumber(row.anonymise_after_months) }),
  })
  const columns: Readonly<Record<string, string>> = {
    holdMinutes: 'hold_minutes',
    lateCancelCount: 'late_cancel_limit_count',
    lateCancelPeriodDays: 'late_cancel_period_days',
    lateCancelDepositMinor: 'late_cancel_deposit',
    maxCourtsAtOnce: 'max_courts_at_once',
    reminderLeadHours: 'reminder_lead_hours',
    anonymiseAfterMonths: 'anonymise_after_months',
  }
  return first ? (columns[first] ?? first) : null
}

const VALIDITY_MONTHS = [1, 3, 6, 12]
const PERIOD_MONTHS_MAX = 36
const PRODUCT_PRICE_MAX = 10_000_000
/** What one holding's opening may come to: `sales_order_line_amounts`' figure. */
const HOLDING_VALUE_MAX = 100_000_000
const MEMBERSHIP_ONLY = ['period_months', 'group_id', 'horizon_days', 'free_activity_id', 'free_minutes_per_period']
const PASS_ONLY = ['activity_id', 'uses', 'minutes_per_use']

const firstGiven = (row: Row, columns: readonly string[]): string | null =>
  columns.find((column) => row[column] !== undefined) ?? null

const membershipProductColumn = (row: Row): string | null => {
  if (!isInt(row.period_months) || row.period_months > PERIOD_MONTHS_MAX) return 'period_months'
  if (row.group_id === undefined) return 'group_id'
  if ((row.free_activity_id === undefined) !== (row.free_minutes_per_period === undefined)) {
    return 'free_minutes_per_period'
  }
  return isInt(row.horizon_days) && row.horizon_days > HORIZON_MAX ? 'horizon_days' : null
}

/** `product_kind_columns`, `product_price`, `product_validity_months`, `product_one_validity`, `product-rules.ts`: each kind takes only its own columns. */
const productColumn = (row: Row): string | null => {
  const { kind } = row
  if (!isInt(row.price) || row.price <= 0 || row.price > PRODUCT_PRICE_MAX) return 'price'
  if (isInt(row.validity_months) && !VALIDITY_MONTHS.includes(row.validity_months)) return 'validity_months'
  if (row.validity_months !== undefined && row.valid_until_date !== undefined) return 'valid_until_date'
  if (kind === 'membership') {
    return firstGiven(row, ['validity_months', 'valid_until_date', ...PASS_ONLY]) ?? membershipProductColumn(row)
  }
  const foreign = firstGiven(row, MEMBERSHIP_ONLY)
  if (foreign) return foreign
  if (kind === 'gift_voucher') {
    if (isInt(row.vat_bp) && row.vat_bp > 0) return 'vat_bp'
    return firstGiven(row, PASS_ONLY)
  }
  // A pass with no service would sell nothing once the admin restores it (`assertItemCount`).
  if (row.activity_id === undefined) return 'activity_id'
  return row.uses === undefined ? 'uses' : null
}

const discountCodeColumn = (row: Row): string | null => {
  const { percent_bp: percent, amount } = row
  if ((percent === undefined) === (amount === undefined)) return 'percent_bp'
  if (percent === 0) return 'percent_bp'
  if (amount === 0) return 'amount'
  return typeof row.valid_from === 'string' && typeof row.valid_to === 'string' && row.valid_from > row.valid_to
    ? 'valid_to'
    : null
}

const windowColumn = (row: Row): string | null =>
  typeof row.valid_from === 'string' && typeof row.valid_until === 'string' && row.valid_from > row.valid_until
    ? 'valid_until'
    : null

const passColumn = (row: Row): string | null => {
  const { uses_remaining: remaining, value_per_use: value } = row
  if (isInt(remaining) && isInt(value) && remaining * value > HOLDING_VALUE_MAX) return 'value_per_use'
  return windowColumn(row)
}

const voucherColumn = (row: Row): string | null => {
  const { face_value: face, remaining_value: remaining } = row
  if (isInt(face) && isInt(remaining) && remaining > face) return 'remaining_value'
  return isInt(remaining) && remaining > HOLDING_VALUE_MAX ? 'remaining_value' : null
}

/**
 * What would fail a CHECK at commit, or what the admin's own screen refuses, for files whose rows stand alone (plan M18,
 * design §3.4, §20 case 4's reasoning): such a row must fail here, by row and column, and never as a failed chunk at
 * midnight. Pure: the row's column that is wrong, or null. It may fill a default the rest of the row is held against.
 */
export const CONFIG_RULES: Readonly<Record<string, (row: Row) => string | null>> = {
  centre_settings: settingsColumn,
  number_series: (row) => (typeof row.pattern === 'string' && !isValidPattern(row.pattern) ? 'pattern' : null),
  activities: activityColumn,
  resources: resourceColumn,
  add_ons: (row) => (isInt(row.price) && row.price > MONEY_MAX ? 'price' : null),
  opening_hours: hoursColumn,
  opening_exceptions: exceptionColumn,
  closures: closureColumn,
  customer_groups: groupColumn,
  benefit_providers: (row) => {
    if (typeof row.mark === 'string' && row.mark.length > MARK_MAX) return 'mark'
    return isInt(row.minutes_per_card) && row.minutes_per_card > CARD_MINUTES_MAX ? 'minutes_per_card' : null
  },
  group_memberships: windowColumn,
  products: productColumn,
  discount_codes: discountCodeColumn,
  passes: passColumn,
  memberships: windowColumn,
  gift_vouchers: voucherColumn,
}
