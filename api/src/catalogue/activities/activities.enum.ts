/** BKG-14: how a customer picks a time; mirrors the Prisma enum `BookingPickMode`. */
export enum BookingPickModeEnum {
  CALENDAR = 'calendar',
  TIME_SLOTS = 'time_slots',
}

/** BKG-3: how an activity may be paid for online; mirrors the Prisma enum `PaymentMethod`. */
export enum PaymentMethodEnum {
  GATEWAY = 'gateway',
  CREDIT = 'credit',
  PASS = 'pass',
  VOUCHER = 'voucher',
  BENEFIT_CARD = 'benefit_card',
}
