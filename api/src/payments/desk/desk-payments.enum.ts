/** What reception records. `gateway` is never a desk tender: a client sending it gets 400 (payments design §4). */
export enum DeskTenderEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
  /** The customer's own credit (credit design §2.4): never rounds and takes nothing tendered. */
  CREDIT = 'credit',
  /** A gift voucher (passes design §4.2): named by its code, at most one per payment, takes nothing tendered. */
  VOUCHER = 'voucher',
}

/** What a desk top-up can be paid with (credit design §4): outside money, so never credit. */
export enum DeskTopUpTenderEnum {
  CASH = 'cash',
  CARD_TERMINAL = 'card_terminal',
}

export enum DueKindEnum {
  CHARGE = 'charge',
  FEE = 'fee',
}

/** Payments design §2.11. */
export enum WriteOffReasonEnum {
  BAD_DEBT = 'bad_debt',
  GOODWILL = 'goodwill',
  OTHER = 'other',
}
