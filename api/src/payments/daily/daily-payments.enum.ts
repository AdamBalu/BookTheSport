/** A row of the day: money in, or money out (shown negative). */
export enum DailyRowKindEnum {
  PAYMENT = 'payment',
  REFUND = 'refund',
}

/** Where the money came in (payments design §2.14). Credit and vouchers are not money coming in, so neither is here. */
export enum DailyMethodEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
  ONLINE = 'online',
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
