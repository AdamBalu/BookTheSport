/** What a wallet row is (credit design §2.10); the client names it from this and the row's facts, never a stored label. */
export enum CreditEntryKindEnum {
  TOP_UP = 'top_up',
  TOP_UP_CORRECTED = 'top_up_corrected',
  BOOKING = 'booking',
  FEE = 'fee',
  /** A pass or a membership bought with credit (credit design §8.6). */
  PRODUCT = 'product',
  REFUND = 'refund',
  /** The drawing's "Vrácení storna": a refund to credit because the customer cancelled. */
  CANCELLATION_REFUND = 'cancellation_refund',
  EXPIRY = 'expiry',
  EXPIRY_RESTORED = 'expiry_restored',
  PAYOUT = 'payout',
  MERGE = 'merge',
  OPENING = 'opening',
}

/** How money came in or went out, on a top-up and a payout. */
export enum CreditEntryMethodEnum {
  GATEWAY = 'gateway',
  APPLE_PAY = 'apple_pay',
  GOOGLE_PAY = 'google_pay',
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
}
