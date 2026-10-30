/**
 * How a desk booking will be paid (reception-calendar design §1.1): `pay_later` falls due at the end (BKG-5), `at_desk`
 * at once. v1 records no payment either way: both are `confirmed_unpaid` until Payments settles them.
 */
export enum DeskPaymentEnum {
  PAY_LATER = 'pay_later',
  AT_DESK = 'at_desk',
}
