import { ProblemCode } from '../format/format.types'

/** Every problem `check` can report, beyond the format's own. The copy per code is `src/import/report/messages.ts`. */
export type CheckCode =
  | ProblemCode
  // Row rules (design §3.1, §3.3, §6, §8.1, §10.1).
  | 'NAME_MISSING'
  | 'PHONE_INVALID'
  | 'EMAIL_INVALID'
  | 'LOCAL_TIME_MISSING'
  | 'LOCAL_TIME_AMBIGUOUS'
  | 'TIME_RANGE_INVALID'
  | 'STATUS_CONTRADICTS_CUTOVER'
  | 'HOLD_NOT_MOVED'
  | 'PAID_ABOVE_AMOUNT'
  | 'CONSENT_WITHOUT_DATE'
  | 'PASS_REMAINING_ABOVE_TOTAL'
  | 'PAYMENT_WITHOUT_TARGET'
  | 'DISCOUNT_CODE_SHORT'
  | 'VOUCHER_CODE_SHORT'
  | 'VOUCHER_CODE_WEAK'
  | 'SERIES_YEAR_PAST_CUTOVER'
  | 'PDF_NOT_FOUND'
  | 'PDF_TOO_LARGE'
  | 'PDF_INVALID'
  // What a CHECK or the admin's own rule refuses (plan M18, design §3.4).
  | 'CONFIG_INVALID'
  | 'PRICE_LIST_INVALID'
  // What a free-text sport or surface was read as (sport presets design §11.2).
  | 'SPORT_MATCHED'
  | 'SPORT_DOUBTFUL'
  | 'SPORT_KEPT_CUSTOM'
  | 'SPORT_ALSO_LIVE'
  | 'SURFACE_MATCHED'
  | 'SURFACE_KEPT_CUSTOM'
  // What a module that is off means for a row (centre modules design §12).
  | 'MODULE_OFF_LIVE'
  | 'MODULE_OFF_HISTORY'
  | 'MODULE_OFF_CONFIG'
  // Across rows (design §5.2, §7.6, §8.1, §10.1, §10.2).
  | 'ID_REPEATED'
  | 'CUSTOMER_UNKNOWN'
  | 'RESOURCE_UNKNOWN'
  | 'REFERENCE_UNKNOWN'
  | 'EMAIL_SHARED_DIFFERENT_NAMES'
  | 'CUSTOMER_DUPLICATE_MERGED'
  | 'CUSTOMER_NUMBER_REPEATED'
  | 'DOCUMENT_NUMBER_REPEATED'
  | 'MEMBERSHIP_OVERLAP'
  | 'BOOKING_OVERLAP'
  | 'ORDER_OF_TWO_CUSTOMERS'
  | 'DEBT_BOOKING_INVALID'
  | 'HOLDING_PRODUCT_KIND'
  | 'VOUCHER_CODE_REPEATED'
  | 'MEMBERSHIP_GROUP_HELD'
  // Against what is live (plan M8, design §5.3, §5.4, §8.1).
  | 'CUSTOMER_NUMBER_TAKEN'
  | 'BOOKING_OVERLAP_LIVE'
  | 'HISTORY_CHANGED_KEPT'
  | 'HISTORY_BECAME_FUTURE'
  | 'BOOKING_CHANGED_KEPT'
  | 'DOCUMENT_NUMBER_STRAY'
  | 'BOOKING_PARTY_CHANGED'
  | 'PROFILE_OURS_WINS'
  | 'CONFIG_OURS_WINS'
  | 'MONEY_CHANGED_AFTER_LOAD'
  | 'DELETED_BOOKING_CANCELLED'
  | 'DELETED_CUSTOMER_KEPT'
  | 'DELETED_MEMBERSHIP_KEPT'
  | 'DELETED_MONEY_ROW'
  // An e-mail someone erased here held, on a row that isn't known to be them (design §10.3).
  | 'ERASED_EMAIL_DROPPED'
  | 'ERASED_EMAIL_NOT_MOVED'
  | 'ERASED_EMAIL_OPEN_MONEY'
  // Of the batch, not a row (design §3.4, §7.7).
  | 'ACTING_STAFF_UNKNOWN'
  | 'FILE_NOT_LOADABLE_YET'

export type CheckSeverity = 'blocker' | 'skip' | 'warning'

/** Names a column and a code, and in `args` row numbers and source ids only: never a value of a person (design §6). */
export interface CheckProblem {
  code: CheckCode
  column: string | null
  severity: CheckSeverity
  args?: Readonly<Record<string, string>>
}

/** A problem of the batch: a file or a source id with no row of this export. */
export interface BatchProblem extends CheckProblem {
  file: string
  id: string | null
}

/** A row's place in the report. */
export interface LocatedProblem extends CheckProblem {
  file: string
  row: number | null
  id: string | null
}
