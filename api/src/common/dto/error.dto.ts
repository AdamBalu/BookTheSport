import { ApiProperty } from '@nestjs/swagger'

/** ADR-0014: stable, closed error codes. Clients translate `code` (`t('errors.<CODE>')`); `message` is for developers. */
export enum ErrorCodeEnum {
  NOT_FOUND = 'NOT_FOUND',
  CENTRE_NOT_FOUND = 'CENTRE_NOT_FOUND',
  CONFLICT = 'CONFLICT',
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  RATE_LIMITED = 'RATE_LIMITED',
  INTERNAL = 'INTERNAL',
  // accounts-sign-in (design §6): one owner adds them all, the web adds their cs + en copy.
  EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED',
  PROFILE_EXISTS = 'PROFILE_EXISTS',
  PROFILE_NOT_FOUND = 'PROFILE_NOT_FOUND',
  INVALID_PHONE = 'INVALID_PHONE',
  EMAIL_TAKEN = 'EMAIL_TAKEN',
  ACCOUNT_CONFLICT = 'ACCOUNT_CONFLICT',
  TWO_FACTOR_REQUIRED = 'TWO_FACTOR_REQUIRED',
  STAFF_EXISTS = 'STAFF_EXISTS',
  LAST_CENTRE_ADMIN = 'LAST_CENTRE_ADMIN',
  OWN_ACCESS_CHANGE = 'OWN_ACCESS_CHANGE',
  STAFF_ALREADY_ACTIVE = 'STAFF_ALREADY_ACTIVE',
  IDENTITY_UNAVAILABLE = 'IDENTITY_UNAVAILABLE',
  // accounts-sign-in review of T5: the invited person's Keycloak account is disabled.
  STAFF_ACCOUNT_DISABLED = 'STAFF_ACCOUNT_DISABLED',
  // centre-administration (design §2.4): the lost-authenticator reset's refusals.
  STAFF_NOT_ACTIVATED = 'STAFF_NOT_ACTIVATED',
  STAFF_TWO_FACTOR_RESET_REFUSED = 'STAFF_TWO_FACTOR_RESET_REFUSED',
  // centre-look (design §7): one owner adds them all, the web adds their cs + en copy.
  BRAND_COLOUR_UNREADABLE = 'BRAND_COLOUR_UNREADABLE',
  INVALID_LOGO = 'INVALID_LOGO',
  FILE_TYPE_NOT_ALLOWED = 'FILE_TYPE_NOT_ALLOWED',
  FILE_TOO_LARGE = 'FILE_TOO_LARGE',
  IMAGE_TOO_SMALL = 'IMAGE_TOO_SMALL',
  IMAGE_UNREADABLE = 'IMAGE_UNREADABLE',
  PHOTO_LIMIT_REACHED = 'PHOTO_LIMIT_REACHED',
  PHOTO_ORDER_MISMATCH = 'PHOTO_ORDER_MISMATCH',
  MAP_LOCATION_INCOMPLETE = 'MAP_LOCATION_INCOMPLETE',
  // centre-look review: a readable SVG outside the allowlist; `details` = [SvgRefusalReason].
  SVG_NOT_SUPPORTED = 'SVG_NOT_SUPPORTED',
  // centre-look review: too many unpublished logo uploads at one centre.
  LOGO_UPLOAD_LIMIT_REACHED = 'LOGO_UPLOAD_LIMIT_REACHED',
  // platform-administration (design §7): one owner adds them all, the web adds their cs + en copy.
  CENTRE_SLUG_TAKEN = 'CENTRE_SLUG_TAKEN',
  CENTRE_SLUG_RESERVED = 'CENTRE_SLUG_RESERVED',
  CENTRE_DOMAIN_TAKEN = 'CENTRE_DOMAIN_TAKEN',
  CENTRE_DOMAIN_NOT_ALLOWED = 'CENTRE_DOMAIN_NOT_ALLOWED',
  CENTRE_SUSPENDED = 'CENTRE_SUSPENDED',
  CENTRE_HAS_ADMIN = 'CENTRE_HAS_ADMIN',
  CENTRE_NOT_SUSPENDED = 'CENTRE_NOT_SUSPENDED',
  DATA_JOB_RUNNING = 'DATA_JOB_RUNNING',
  IMPORT_IN_PROGRESS = 'IMPORT_IN_PROGRESS',
  SNAPSHOT_NOT_READY = 'SNAPSHOT_NOT_READY',
  SNAPSHOT_SCHEMA_MISMATCH = 'SNAPSHOT_SCHEMA_MISMATCH',
  RESTORE_ACCOUNT_CONFLICT = 'RESTORE_ACCOUNT_CONFLICT',
  // resources-opening-hours (design §4): one owner adds them all, the web adds their cs + en copy.
  ACTIVITY_NAME_TAKEN = 'ACTIVITY_NAME_TAKEN',
  RESOURCE_NAME_TAKEN = 'RESOURCE_NAME_TAKEN',
  ADD_ON_NAME_TAKEN = 'ADD_ON_NAME_TAKEN',
  CATALOGUE_LIMIT_REACHED = 'CATALOGUE_LIMIT_REACHED',
  CATALOGUE_ITEM_ARCHIVED = 'CATALOGUE_ITEM_ARCHIVED',
  // details = [count]: the bookings still to come that an archive of the activity or court would strand.
  CATALOGUE_ITEM_HAS_BOOKINGS = 'CATALOGUE_ITEM_HAS_BOOKINGS',
  INVALID_BOOKING_LENGTHS = 'INVALID_BOOKING_LENGTHS',
  PICK_MODE_DISABLED = 'PICK_MODE_DISABLED',
  INVALID_SEASON = 'INVALID_SEASON',
  OPENING_HOURS_INVALID = 'OPENING_HOURS_INVALID',
  OPENING_SCHEDULE_PAST = 'OPENING_SCHEDULE_PAST',
  OPENING_EXCEPTION_OVERLAP = 'OPENING_EXCEPTION_OVERLAP',
  OPENING_EXCEPTION_PAST = 'OPENING_EXCEPTION_PAST',
  RESOURCE_CLOSURE_OVERLAP = 'RESOURCE_CLOSURE_OVERLAP',
  RESOURCE_CLOSURE_PAST = 'RESOURCE_CLOSURE_PAST',
  // details: none for a list's validFrom/validTo; else the failing surcharge indexes, request body order (pricing T4).
  INVALID_TIME_WINDOW = 'INVALID_TIME_WINDOW',
  // pricing (design §4): one owner adds them all, the web adds their cs + en copy.
  GROUP_NAME_TAKEN = 'GROUP_NAME_TAKEN',
  DEFAULT_GROUP_LOCKED = 'DEFAULT_GROUP_LOCKED',
  CUSTOMER_GROUP_ARCHIVED = 'CUSTOMER_GROUP_ARCHIVED',
  INVALID_GROUP_VALIDITY = 'INVALID_GROUP_VALIDITY',
  GROUP_MEMBERSHIP_OVERLAP = 'GROUP_MEMBERSHIP_OVERLAP',
  PRICING_LIMIT_REACHED = 'PRICING_LIMIT_REACHED',
  INVALID_VAT_RATE = 'INVALID_VAT_RATE',
  // details = the failing row indexes in request body order (pricing T4).
  INVALID_PRICE_BAND = 'INVALID_PRICE_BAND',
  // details = [first row index, second row index] in request body order (pricing T4).
  PRICE_ROWS_OVERLAP = 'PRICE_ROWS_OVERLAP',
  // details = the row indexes without a default-group cell, in `PriceListDto.rows` order (day-set order, as GET answers
  // the saved draft; publish has no body); [] for a list without rows (pricing T4).
  PRICE_LIST_INCOMPLETE = 'PRICE_LIST_INCOMPLETE',
  PRICE_LIST_PUBLISHED = 'PRICE_LIST_PUBLISHED',
  // details: none on a create; [open draft id] on an archive of the list it supersedes (pricing T4).
  PRICE_LIST_DRAFT_EXISTS = 'PRICE_LIST_DRAFT_EXISTS',
  // details: none (not supersedable), ['filter_changed'], or ['ends_early', first uncovered LocalDate, predecessor's
  // validTo or 'open'] (the supersede rule, pricing T4).
  PRICE_LIST_SUPERSEDED = 'PRICE_LIST_SUPERSEDED',
  PRICE_LIST_PAST = 'PRICE_LIST_PAST',
  // details = [the overlapping published list id] from the pre-check; none on the exclusion race (pricing T4).
  PRICE_LIST_OVERLAP = 'PRICE_LIST_OVERLAP',
  // details = [UnpricedReason, LocalDate, minute-of-day as string] (pricing T3).
  PRICE_UNAVAILABLE = 'PRICE_UNAVAILABLE',
  RESOURCE_NOT_FOR_ACTIVITY = 'RESOURCE_NOT_FOR_ACTIVITY',
  ADD_ON_NOT_OFFERED = 'ADD_ON_NOT_OFFERED',
  // customer-booking (design §4).
  // details = [resourceId, …]: the courts of the request that cannot be booked online, in request order (design §18.3).
  SLOT_UNAVAILABLE = 'SLOT_UNAVAILABLE',
  // details = [resourceId, …]: the taken courts, in request order (design §18.3).
  SLOT_TAKEN = 'SLOT_TAKEN',
  HOLD_EXPIRED = 'HOLD_EXPIRED',
  // details = [the caller's effective court limit, as a string] (design §18.1).
  HOLD_LIMIT_REACHED = 'HOLD_LIMIT_REACHED',
  BOOKING_NOT_HELD = 'BOOKING_NOT_HELD',
  // details = [totalMinor, fingerprint] of the new quote.
  PRICE_CHANGED = 'PRICE_CHANGED',
  ONLINE_PAYMENT_UNAVAILABLE = 'ONLINE_PAYMENT_UNAVAILABLE',
  PAYMENT_METHOD_UNAVAILABLE = 'PAYMENT_METHOD_UNAVAILABLE',
  // details = [owedMinor].
  BOOKING_BLOCKED_DEBT = 'BOOKING_BLOCKED_DEBT',
  // details = [strikes, depositMinor].
  BOOKING_BLOCKED_LIMIT = 'BOOKING_BLOCKED_LIMIT',
  // details = [mode, requiredMinor, missingMinor] (centre booking rules plan §1).
  BOOKING_BLOCKED_TOP_UP = 'BOOKING_BLOCKED_TOP_UP',
  TERMS_CONSENT_REQUIRED = 'TERMS_CONSENT_REQUIRED',
  CANCELLATION_NOT_ALLOWED = 'CANCELLATION_NOT_ALLOWED',
  // details = [feeMinor], the current fee.
  FEE_CHANGED = 'FEE_CHANGED',
  REFUND_UNAVAILABLE = 'REFUND_UNAVAILABLE',
  REFUND_REASON_REQUIRED = 'REFUND_REASON_REQUIRED',
  // details = [refundableMinor].
  REFUND_TOO_LARGE = 'REFUND_TOO_LARGE',
  // details = [realMinor], what of the customer's test-mode draws was real money, and so can still go back.
  REFUND_TEST_MONEY = 'REFUND_TEST_MONEY',
  REFUND_NOT_RESOLVABLE = 'REFUND_NOT_RESOLVABLE',
  REFUND_TARGET_UNAVAILABLE = 'REFUND_TARGET_UNAVAILABLE',
  TOP_UP_RULE_NEEDS_CREDIT = 'TOP_UP_RULE_NEEDS_CREDIT',
  INVALID_CANCELLATION_TIERS = 'INVALID_CANCELLATION_TIERS',
  // details = the 0-based positions of `courtLimit.groups` whose limit is not above the centre's (design §18.3).
  INVALID_COURT_LIMIT = 'INVALID_COURT_LIMIT',
  WATCH_NOT_NEEDED = 'WATCH_NOT_NEEDED',
  WATCH_LIMIT_REACHED = 'WATCH_LIMIT_REACHED',
  // customers (design §4.2): one owner adds them all, the web adds their cs + en copy.
  INVALID_SEARCH_QUERY = 'INVALID_SEARCH_QUERY',
  // details = [survivorId].
  CUSTOMER_MERGED = 'CUSTOMER_MERGED',
  MERGE_SAME_PROFILE = 'MERGE_SAME_PROFILE',
  MERGE_BOTH_SIGNED_IN = 'MERGE_BOTH_SIGNED_IN',
  MERGE_ACCOUNT_ON_DUPLICATE = 'MERGE_ACCOUNT_ON_DUPLICATE',
  CUSTOMER_FIELD_OWNED_BY_ACCOUNT = 'CUSTOMER_FIELD_OWNED_BY_ACCOUNT',
  CUSTOMER_NOTE_LIMIT = 'CUSTOMER_NOTE_LIMIT',
  GROUP_NOT_GRANTABLE = 'GROUP_NOT_GRANTABLE',
  GROUP_MEMBERSHIP_MANAGED = 'GROUP_MEMBERSHIP_MANAGED',
  NOT_A_DUPLICATE_PAIR = 'NOT_A_DUPLICATE_PAIR',
  BOOKING_BLOCKED = 'BOOKING_BLOCKED',
  SUPPORT_REQUEST_OPEN = 'SUPPORT_REQUEST_OPEN',
  SUPPORT_GRANT_NOT_PENDING = 'SUPPORT_GRANT_NOT_PENDING',
  SUPPORT_GRANT_NOT_ACTIVE = 'SUPPORT_GRANT_NOT_ACTIVE',
  // reception-calendar (design §4.2): the web adds their cs + en copy.
  // details = [reason]: held, ended or not_active.
  BOOKING_NOT_MOVABLE = 'BOOKING_NOT_MOVABLE',
  // details = [reason]: not_started or not_active.
  NO_SHOW_NOT_ALLOWED = 'NO_SHOW_NOT_ALLOWED',
  // details = [version]: the booking's current version, so the panel refreshes.
  BOOKING_CHANGED = 'BOOKING_CHANGED',
  // check-in (design §4.2): the web adds their cs + en copy.
  CHECK_IN_OFF = 'CHECK_IN_OFF',
  // details = [reason, opensAt?]: off, too_early, already_checked_in, completed, not_active, or ended from the kiosk.
  CHECK_IN_NOT_ALLOWED = 'CHECK_IN_NOT_ALLOWED',
  // details = [reason]: not_checked_in or day_over.
  CHECK_IN_UNDO_NOT_ALLOWED = 'CHECK_IN_UNDO_NOT_ALLOWED',
  SELF_CHECK_IN_OFF = 'SELF_CHECK_IN_OFF',
  SELF_CHECK_IN_NEEDS_DESK = 'SELF_CHECK_IN_NEEDS_DESK',
  KIOSK_LIMIT_REACHED = 'KIOSK_LIMIT_REACHED',
  // benefit-cards (design §4.2): the web adds their cs + en copy.
  BENEFIT_PROVIDER_NAME_TAKEN = 'BENEFIT_PROVIDER_NAME_TAKEN',
  BENEFIT_PROVIDER_LIMIT_REACHED = 'BENEFIT_PROVIDER_LIMIT_REACHED',
  BENEFIT_NOT_COVERED = 'BENEFIT_NOT_COVERED',
  // details = [remainderMinor]: the remainder under the current coverage.
  BENEFIT_COVERAGE_CHANGED = 'BENEFIT_COVERAGE_CHANGED',
  // details = [maxCards].
  BENEFIT_CARDS_TOO_MANY = 'BENEFIT_CARDS_TOO_MANY',
  // details = [bookingId]: the booking in the action whose cards were not confirmed.
  BENEFIT_CARDS_UNCONFIRMED = 'BENEFIT_CARDS_UNCONFIRMED',
  BENEFIT_NOT_APPLICABLE = 'BENEFIT_NOT_APPLICABLE',
  BENEFIT_NEEDS_CHECK_IN = 'BENEFIT_NEEDS_CHECK_IN',
  // customer-data-gdpr design §4.2.
  CUSTOMER_ANONYMISED = 'CUSTOMER_ANONYMISED',
  // details = [centreName, blocker], repeated by pair.
  ERASURE_BLOCKED = 'ERASURE_BLOCKED',
  REAUTH_REQUIRED = 'REAUTH_REQUIRED',
  ACCOUNT_ERASURE_PENDING = 'ACCOUNT_ERASURE_PENDING',
  ERASURE_REAPPLY_FAILED = 'ERASURE_REAPPLY_FAILED',
  // payments design §2.10.
  NUMBER_SERIES_INVALID = 'NUMBER_SERIES_INVALID',
  NUMBER_GOES_DOWN = 'NUMBER_GOES_DOWN',
  COMPANY_INCOMPLETE = 'COMPANY_INCOMPLETE',
  GATEWAY_CREDENTIALS_REJECTED = 'GATEWAY_CREDENTIALS_REJECTED',
  // 502: the gateway could not be asked, which says nothing about the credentials.
  GATEWAY_UNAVAILABLE = 'GATEWAY_UNAVAILABLE',
  PAYMENT_IN_PROGRESS = 'PAYMENT_IN_PROGRESS',
  PAYMENT_ATTEMPTS_EXCEEDED = 'PAYMENT_ATTEMPTS_EXCEEDED',
  // The attempt was cancelled, or given up on, while the gateway was answering: its page is not handed out.
  PAYMENT_ATTEMPT_ENDED = 'PAYMENT_ATTEMPT_ENDED',
  LIVE_PAYMENTS_DISABLED = 'LIVE_PAYMENTS_DISABLED',
  GATEWAY_WENT_LIVE = 'GATEWAY_WENT_LIVE',
  // payments design §2.11, §2.13.
  NOTHING_DUE = 'NOTHING_DUE',
  PAYMENT_AMOUNT_MISMATCH = 'PAYMENT_AMOUNT_MISMATCH',
  INVOICE_EXISTS = 'INVOICE_EXISTS',
  // Late money that went back, or a payment refunded whole: there is nothing left to invoice.
  INVOICE_NOT_AVAILABLE = 'INVOICE_NOT_AVAILABLE',
  // passes design §7: a product's fields do not fit its kind.
  PRODUCT_INVALID = 'PRODUCT_INVALID',
  // passes design §7: archived, past its date, or naming a group or an activity since archived.
  PRODUCT_NOT_ON_SALE = 'PRODUCT_NOT_ON_SALE',
  // A chosen start: not offered on this product; before today; past how far ahead the customer may choose (details: the
  // last day); past the product's own last day (details: that day).
  VALID_FROM_NOT_ALLOWED = 'VALID_FROM_NOT_ALLOWED',
  VALID_FROM_IN_PAST = 'VALID_FROM_IN_PAST',
  VALID_FROM_TOO_FAR = 'VALID_FROM_TOO_FAR',
  VALID_FROM_AFTER_END = 'VALID_FROM_AFTER_END',
  // passes design §7: a pass that does not fit, a use that needs a booking, a voided holding, figures that moved.
  PASS_NOT_APPLICABLE = 'PASS_NOT_APPLICABLE',
  PASS_USE_NEEDS_BOOKING = 'PASS_USE_NEEDS_BOOKING',
  HOLDING_VOID = 'HOLDING_VOID',
  // passes design §8.4: a free-time pass, an imported or empty holding, or a payment whose money only a void may return.
  HOLDING_NOT_REFUNDABLE = 'HOLDING_NOT_REFUNDABLE',
  // A void of a pass with uses on a booking not yet played, whose ids are the details: a return would land on a dead account.
  PASS_HAS_UPCOMING_USES = 'PASS_HAS_UPCOMING_USES',
  TENDERS_CHANGED = 'TENDERS_CHANGED',
  // passes G-V12: a service that is not booked has no courts, either way round.
  ACTIVITY_HAS_RESOURCES = 'ACTIVITY_HAS_RESOURCES',
  ACTIVITY_NOT_BOOKABLE = 'ACTIVITY_NOT_BOOKABLE',
  // passes design §2.5: it would use up the code and save nothing.
  DISCOUNT_NOT_WITH_PASS = 'DISCOUNT_NOT_WITH_PASS',
  // passes design §2.6: what a right code that cannot be used says; wrong and unknown read the same.
  CODE_NOT_VALID = 'CODE_NOT_VALID',
  CODE_EXPIRED = 'CODE_EXPIRED',
  CODE_USED_UP = 'CODE_USED_UP',
  CODE_NOT_FOR_ACTIVITY = 'CODE_NOT_FOR_ACTIVITY',
  CODE_ATTEMPTS_BLOCKED = 'CODE_ATTEMPTS_BLOCKED',
  VOUCHER_EMPTY = 'VOUCHER_EMPTY',
  VOUCHER_NOT_READY = 'VOUCHER_NOT_READY',
  DOCUMENT_RENDER_FAILED = 'DOCUMENT_RENDER_FAILED',
  // credit design §2.3, §2.4, §4.
  CREDIT_TOP_UP_AMOUNT_INVALID = 'CREDIT_TOP_UP_AMOUNT_INVALID',
  CREDIT_TOP_UP_OFF = 'CREDIT_TOP_UP_OFF',
  // details = [availableMinor].
  CREDIT_INSUFFICIENT = 'CREDIT_INSUFFICIENT',
  CREDIT_NOTHING_EXPIRED = 'CREDIT_NOTHING_EXPIRED',
  CREDIT_UNAVAILABLE = 'CREDIT_UNAVAILABLE',
  CREDIT_PAYOUT_OFF = 'CREDIT_PAYOUT_OFF',
  // credit design §2.9: a payout of credit with unvoided test money in it.
  CREDIT_TEST_MONEY = 'CREDIT_TEST_MONEY',
  // details = the figure that holds now: [availableMinor] on a payout, [drawMinor] on a draw.
  CREDIT_CHANGED = 'CREDIT_CHANGED',
  // sport presets design §5: a preset carries its own racket mark, and a surface name goes with `other` only.
  ACTIVITY_RACKET_NOT_CUSTOM = 'ACTIVITY_RACKET_NOT_CUSTOM',
  SURFACE_NAME_NOT_OTHER = 'SURFACE_NAME_NOT_OTHER',
  // centre modules design §7: a route that isn't there for this centre.
  MODULE_OFF = 'MODULE_OFF',
  // centre modules design §5: details = `kind:count`, or `kind` where no count applies.
  MODULE_LIVE = 'MODULE_LIVE',
  // centre modules design §3, rule 2: details = the missing parents, or the dependants still on.
  MODULE_NEEDS = 'MODULE_NEEDS',
  // centre modules design §3, rule 1.
  MODULE_CORE_REQUIRED = 'MODULE_CORE_REQUIRED',
  // centre modules design §6.3: details = `day_over` or `undone`.
  ENTRY_NOT_UNDOABLE = 'ENTRY_NOT_UNDOABLE',
  // trial design §2.2, §2.5: the anonymous trial signup.
  TRIAL_SIGNUP_CLOSED = 'TRIAL_SIGNUP_CLOSED',
  TRIAL_CHALLENGE_FAILED = 'TRIAL_CHALLENGE_FAILED',
  // 503: the challenge could not be verified, so the signup fails closed.
  TRIAL_CHALLENGE_UNAVAILABLE = 'TRIAL_CHALLENGE_UNAVAILABLE',
  TRIAL_LIMIT_CLIENT = 'TRIAL_LIMIT_CLIENT',
  TRIAL_CAPACITY_REACHED = 'TRIAL_CAPACITY_REACHED',
  // self-service trial (design §3.2, §1.4): what a trial centre cannot do, and a trial account outside its trial.
  TRIAL_RESTRICTED = 'TRIAL_RESTRICTED',
  TRIAL_ACCOUNT_ELSEWHERE = 'TRIAL_ACCOUNT_ELSEWHERE',
  // trial design §6 S1: an upload would take a trial centre past TRIAL_DOCUMENT_QUOTA_MB (413).
  TRIAL_STORAGE_FULL = 'TRIAL_STORAGE_FULL',
}

export class ErrorDto {
  @ApiProperty()
  statusCode: number

  @ApiProperty({ enum: ErrorCodeEnum, enumName: 'ErrorCode' })
  code: ErrorCodeEnum

  @ApiProperty()
  message: string

  @ApiProperty({ type: [String], required: false })
  details?: string[]
}
