import { CheckInRefusal } from './check-in-rules'

/** How the check-in view was opened: a scanned code or a pick at the desk. */
export enum CheckInViaEnum {
  QR = 'qr',
  MANUAL = 'manual',
}

/** Why a booking cannot be checked in now (`check-in-rules.ts`). */
export enum CheckInRefusalEnum {
  OFF = 'off',
  TOO_EARLY = 'too_early',
  ALREADY_CHECKED_IN = 'already_checked_in',
  COMPLETED = 'completed',
  NOT_ACTIVE = 'not_active',
}

/** Why a check-in cannot be undone (`check-in-rules.ts`). */
export enum CheckInUndoRefusalEnum {
  NOT_CHECKED_IN = 'not_checked_in',
  DAY_OVER = 'day_over',
}

/** What needs the desk (design §2.2); `verify_benefit` is reserved and never produced in v1. */
export enum CheckInReasonKindEnum {
  UNPAID = 'unpaid',
  DEBT = 'debt',
  DOCUMENT_EXPIRED = 'document_expired',
  DOCUMENT_UNVERIFIED = 'document_unverified',
  VERIFY_BENEFIT = 'verify_benefit',
}

/** Shown on the result, needs nothing (STU-1). */
export enum CheckInConfirmationKindEnum {
  DOCUMENT_VALID = 'document_valid',
}

/** How a person was checked in; mirrors the Prisma enum `CheckInMethod`. */
export enum CheckInMethodEnum {
  DESK_SCAN = 'desk_scan',
  DESK_MANUAL = 'desk_manual',
  SELF_SERVICE = 'self_service',
}

/** The rule's refusal as the api's enum: the check-in view and the calendar's previews answer the same value. */
export const CHECK_IN_REFUSALS: Record<CheckInRefusal, CheckInRefusalEnum> = {
  off: CheckInRefusalEnum.OFF,
  too_early: CheckInRefusalEnum.TOO_EARLY,
  already_checked_in: CheckInRefusalEnum.ALREADY_CHECKED_IN,
  completed: CheckInRefusalEnum.COMPLETED,
  not_active: CheckInRefusalEnum.NOT_ACTIVE,
}
