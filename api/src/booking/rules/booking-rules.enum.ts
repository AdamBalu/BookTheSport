/** BKG-6: the unit of a fee tier's threshold before the start; mirrors the Prisma enum `TimeUnit`. */
export enum TimeUnitEnum {
  MINUTES = 'minutes',
  HOURS = 'hours',
  DAYS = 'days',
}

/** BKG-6, XC-25: a share of the booking (basis points) or a fixed amount (minor units); mirrors `FeeKind`. */
export enum FeeKindEnum {
  PERCENT = 'percent',
  FIXED = 'fixed',
}

/** BKG-6: where a cancellation's refund goes; mirrors the Prisma enum `RefundTarget`. */
export enum RefundTargetEnum {
  CREDIT = 'credit',
  ORIGINAL_METHOD = 'original_method',
}

/** CHK-0: which ended bookings complete by themselves; mirrors the Prisma enum `CheckInMode` (check-in design §2.4). */
export enum CheckInModeEnum {
  WHEN_NEEDED = 'when_needed',
  OFF = 'off',
  EVERYONE = 'everyone',
}

/** Top-up before booking online (centre booking rules plan §1); mirrors the Prisma enum `TopUpRuleMode`. */
export enum TopUpRuleModeEnum {
  OFF = 'off',
  FIRST_BOOKING = 'first_booking',
  EVERY_BOOKING = 'every_booking',
}
