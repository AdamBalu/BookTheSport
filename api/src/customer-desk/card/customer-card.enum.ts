// The card's enums mirror booking's and pricing's (same values and Swagger names, so the web gets one type each); the
// desk reaches neither module's enum files (depcruise booking-public-surface-desk, pricing-public-surface).

/** BKG-10, effective (a stale hold is `expired`); mirrors `BookingStatus`. */
export enum DeskBookingStatusEnum {
  HELD = 'held',
  CONFIRMED_UNPAID = 'confirmed_unpaid',
  CONFIRMED_PAID = 'confirmed_paid',
  CHECKED_IN = 'checked_in',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  NO_SHOW = 'no_show',
  EXPIRED = 'expired',
}

/** What the settlement port says of a booking's own price; mirrors booking's `PaymentState`. */
export enum DeskPaymentStateEnum {
  PAID = 'paid',
  PARTLY_PAID = 'partly_paid',
  UNPAID = 'unpaid',
}

/** PRC-3; mirrors the Prisma enum `GroupJoinRule`. */
export enum DeskGroupJoinRuleEnum {
  AUTOMATIC = 'automatic',
  MANUAL = 'manual',
  DESK_VERIFIED = 'desk_verified',
  MEMBERSHIP = 'membership',
}

/** XC-26; mirrors the Prisma enum `GroupValidityKind`. */
export enum DeskGroupValidityKindEnum {
  PERMANENT = 'permanent',
  UNTIL_DATE = 'until_date',
  YEARLY = 'yearly',
  MONTHS = 'months',
  DOCUMENT = 'document',
}

/** Where a membership came from; mirrors the Prisma enum `GroupMembershipSource`. */
export enum GroupMembershipSourceEnum {
  MANUAL = 'manual',
  DESK_VERIFIED = 'desk_verified',
  CUSTOMER_CLAIMED = 'customer_claimed',
  MEMBERSHIP = 'membership',
  IMPORTED = 'imported',
}

/** An unpaid item: a cancellation or no-show fee, or a booking's charge. */
export enum DebtItemKindEnum {
  CANCELLATION_FEE = 'cancellation_fee',
  NO_SHOW_FEE = 'no_show_fee',
  CHARGE = 'charge',
}

/** The history dialog's two lists. */
export enum CustomerBookingScopeEnum {
  UPCOMING = 'upcoming',
  PAST = 'past',
}

/** The top-up rule's mode as the desk shows it (centre booking rules plan §1); the same values as `TopUpRuleMode`. */
export enum DeskTopUpRuleModeEnum {
  FIRST_BOOKING = 'first_booking',
  EVERY_BOOKING = 'every_booking',
}
