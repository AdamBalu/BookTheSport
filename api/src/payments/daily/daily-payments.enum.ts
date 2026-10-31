/** A row of the day: money in, or money out (shown negative). */
export enum DailyRowKindEnum {
  PAYMENT = 'payment',
  REFUND = 'refund',
}

/**
 * How the day was paid (payments design §2.14). Credit is not money coming in, so it is not here. A voucher is its own row,
 * outside the drawer and "online": value that was sold earlier, shown so the day adds up (passes design §7).
 */
export enum DailyMethodEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
  ONLINE = 'online',
  VOUCHER = 'voucher',
}

/** What a row was for: facts, so the screen words them in the viewer's language. */
export enum DailyItemKindEnum {
  BOOKING = 'booking',
  FEE = 'fee',
  PRODUCT = 'product',
  CREDIT_TOP_UP = 'credit_top_up',
  CREDIT_PAYOUT = 'credit_payout',
  OTHER = 'other',
}
