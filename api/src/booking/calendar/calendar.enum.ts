/** A reception calendar day (reception-calendar design §4.2): `closed` when no shown resource has open hours. */
export enum CalendarDayStateEnum {
  OPEN = 'open',
  CLOSED = 'closed',
}

/** The one mark of a block (design §2.2), the first that applies; `verify_benefit` is reserved (benefit-cards). */
export enum CalendarAttentionEnum {
  NO_SHOW = 'no_show',
  CLOSURE = 'closure',
  OUTSIDE_HOURS = 'outside_hours',
  VERIFY_BENEFIT = 'verify_benefit',
  UNPAID = 'unpaid',
}

/** Where a booking was made; mirrors the Prisma enum `BookingSource`. */
export enum CalendarBookingSourceEnum {
  ONLINE = 'online',
  DESK = 'desk',
}

/** How a booking came to be (imported history is read-only); mirrors the Prisma enum `BookingOrigin`. */
export enum CalendarBookingOriginEnum {
  NATIVE = 'native',
  IMPORTED = 'imported',
  IMPORTED_HISTORY = 'imported_history',
}

/** Why a resource is closed; mirrors the Prisma enum `ClosureReasonKind` (catalogue's `ClosureReasonKindEnum`). */
export enum CalendarClosureReasonEnum {
  REPAIR = 'repair',
  TOURNAMENT = 'tournament',
  OTHER = 'other',
}
