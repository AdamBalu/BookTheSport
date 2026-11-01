/**
 * How a desk booking will be paid (reception-calendar design §1.1): both fall due at the end of the slot (BKG-5, owner's
 * decision in payments design §13.10), so a court not yet played is no debt; `at_desk` only opens the payment at once.
 */
export enum DeskPaymentEnum {
  PAY_LATER = 'pay_later',
  AT_DESK = 'at_desk',
}
