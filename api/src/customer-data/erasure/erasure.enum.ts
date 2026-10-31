/** What holds an erasure back (customer-data-gdpr design §2.3.1). */
export enum ErasureBlockerEnum {
  UPCOMING_BOOKING = 'upcoming_booking',
  DEBT = 'debt',
  CREDIT = 'credit',
  PENDING_PAYMENT = 'pending_payment',
  /** A usable pass whose account holds value (passes design §9.2). */
  PASS = 'pass',
}

/** What happens to the shared login (design §2.4). Told to the customer only, never to a centre's staff (XC-3). */
export enum LoginOutcomeEnum {
  REMOVED = 'removed',
  KEPT_OTHER_PROFILES = 'kept_other_profiles',
  KEPT_STAFF = 'kept_staff',
  KEPT_PLATFORM_ADMIN = 'kept_platform_admin',
}
