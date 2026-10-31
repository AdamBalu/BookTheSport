/** PRC-2: a court-time cell prices one hour or one slot; mirrors the engine's `PriceUnit` (and the Prisma enum). */
export enum QuotePriceUnitEnum {
  PER_HOUR = 'per_hour',
  PER_SLOT = 'per_slot',
}

/** A surcharge or add-on per hour or once per booking; mirrors the engine's `ChargeUnit` (and the Prisma enum). */
export enum QuoteChargeUnitEnum {
  PER_BOOKING = 'per_booking',
  PER_HOUR = 'per_hour',
}

/** The kinds of a quote line on the quote routes (design §4); they take no code, so never a `discount`. */
export enum QuoteLineKindEnum {
  COURT_TIME = 'court_time',
  SURCHARGE = 'surcharge',
  ADD_ON = 'add_on',
}
