/** BKG-10: one status per booking, as every reader shows it (a stale hold is `expired`); mirrors `BookingStatus`. */
export enum BookingStatusEnum {
  HELD = 'held',
  CONFIRMED_UNPAID = 'confirmed_unpaid',
  CONFIRMED_PAID = 'confirmed_paid',
  CHECKED_IN = 'checked_in',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  NO_SHOW = 'no_show',
  EXPIRED = 'expired',
}

/** `MyBookingDto.payment.state`: what the settlement port says was settled of the booking's own price. */
export enum PaymentStateEnum {
  PAID = 'paid',
  PARTLY_PAID = 'partly_paid',
  UNPAID = 'unpaid',
}

/** RES-5: how an add-on is charged; mirrors the Prisma enum `ChargeUnit`. */
export enum BookingChargeUnitEnum {
  PER_BOOKING = 'per_booking',
  PER_HOUR = 'per_hour',
}
