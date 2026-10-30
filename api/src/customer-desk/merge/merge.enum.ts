/** Why a pair cannot be merged as oriented (customers design §2.9 step 2; architect's call 8). */
export enum MergeRefusalEnum {
  /** Both profiles have an account: two sign-ins never become one. */
  BOTH_SIGNED_IN = 'both_signed_in',
  /** The duplicate has an account and the survivor does not: swap the pair, an account profile is never merged away. */
  ACCOUNT_ON_DUPLICATE = 'account_on_duplicate',
}

/** A contact the survivor lacks and takes from the duplicate (architect's call 10). */
export enum MergeFillEnum {
  PHONE = 'phone',
  EMAIL = 'email',
}
