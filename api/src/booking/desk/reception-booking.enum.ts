/** Why a booking cannot be moved (reception-calendar design §2.4; the detail of 409 `BOOKING_NOT_MOVABLE`). */
export enum BookingMoveBlockEnum {
  HELD = 'held',
  ENDED = 'ended',
  NOT_ACTIVE = 'not_active',
}

/** Why a no-show cannot be marked (design §2.5; the detail of 409 `NO_SHOW_NOT_ALLOWED`). */
export enum NoShowBlockEnum {
  NOT_STARTED = 'not_started',
  NOT_ACTIVE = 'not_active',
}

/** Why staff cannot cancel (design §2.5; the detail of 409 `CANCELLATION_NOT_ALLOWED`). */
export enum StaffCancelBlockEnum {
  STARTED = 'started',
  NOT_ACTIVE = 'not_active',
}

/** Why a staff cancellation is free of fee and strike (RES-7, design §2.6). */
export enum StaffCancelFreeEnum {
  CLOSURE = 'closure',
  OUTSIDE_HOURS = 'outside_hours',
}

/** What happened to a booking (its history); mirrors the Prisma enum `BookingEventKind`. */
export enum BookingEventKindEnum {
  CREATED = 'created',
  STATUS_CHANGED = 'status_changed',
  HOLD_RELEASED = 'hold_released',
  MOVED = 'moved',
  FEE_WAIVED = 'fee_waived',
  LIMIT_LIFTED = 'limit_lifted',
}

/** Who did it; mirrors the Prisma enum `ActorKind`. */
export enum BookingActorKindEnum {
  CUSTOMER = 'customer',
  STAFF = 'staff',
  PLATFORM_ADMIN = 'platform_admin',
  SYSTEM = 'system',
  IMPORT = 'import',
}

/**
 * CUS-7 / BKG-7 in the hover card: a staff block wins over the online booking limit. The same values and schema name as
 * the customer desk's `CustomerStandingEnum`, which booking cannot import.
 */
export enum HoverStandingEnum {
  BLOCKED = 'blocked',
  LIMITED = 'limited',
}

/** A group's join rule; the same values and schema name as pricing's `GroupJoinRuleEnum` (pricing keeps it private). */
export enum HoverJoinRuleEnum {
  AUTOMATIC = 'automatic',
  MANUAL = 'manual',
  DESK_VERIFIED = 'desk_verified',
  MEMBERSHIP = 'membership',
}
