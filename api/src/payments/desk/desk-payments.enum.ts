/** What reception records. `gateway` is never a desk tender: a client sending it gets 400 (payments design §4). */
export enum DeskTenderEnum {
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
