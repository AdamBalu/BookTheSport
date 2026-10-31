/** What a search hit matched on (customers design §4.2); `app_customer_search` returns these values. */
export enum MatchedByEnum {
  NAME = 'name',
  PHONE = 'phone',
  EMAIL = 'email',
  CUSTOMER_NUMBER = 'customer_number',
  QR = 'qr',
}

/** CUS-7 / BKG-7 on a hit or row: a staff block wins over the online booking limit. */
export enum CustomerStandingEnum {
  BLOCKED = 'blocked',
  LIMITED = 'limited',
}

/**
 * A group's join rule as the desk shows it. The same values and schema name as pricing's `GroupJoinRuleEnum`, which
 * the pricing public surface keeps private.
 */
export enum DeskJoinRuleEnum {
  AUTOMATIC = 'automatic',
  MANUAL = 'manual',
  DESK_VERIFIED = 'desk_verified',
  MEMBERSHIP = 'membership',
}
