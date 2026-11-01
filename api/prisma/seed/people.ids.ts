/**
 * Fixed ids of seeded customer profiles that later seeds and specs address directly (pricing design §8): the test
 * customer's jih and sever profiles, the walk-in and the claim fixture (written by `identities.seed.ts`), the desk
 * profile Eva Svobodová (written by `pricing.seed.ts`; student-status reuses her), and customer-booking's profiles
 * (written by `identities.seed.ts`).
 */
export const PEOPLE_IDS = {
  jihCustomer: 'c2000000-0000-4000-8000-000000000101',
  severCustomer: 'c2000000-0000-4000-8000-000000000102',
  walkIn: 'c2000000-0000-4000-8000-000000000201',
  claimFixture: 'c2000000-0000-4000-8000-000000000202',
  evaSvobodova: 'c2000000-0000-4000-8000-000000000203',
  // customer-booking design §10 (ADR draft G): the four booking test customers' jih profiles and the filler desk profile.
  jihTrusted: 'c2000000-0000-4000-8000-000000000103',
  jihLimited: 'c2000000-0000-4000-8000-000000000104',
  jihDebt: 'c2000000-0000-4000-8000-000000000105',
  jihWatch: 'c2000000-0000-4000-8000-000000000106',
  martinKratky: 'c2000000-0000-4000-8000-000000000204',
  // customers design §10.1 (ADR draft G): the blocked customer's jih and sever profiles and the duplicate's account
  // profile (written by `identities.seed.ts`; the block and the desk twin by `customers.seed.ts`).
  jihBlocked: 'c2000000-0000-4000-8000-000000000107',
  jihDup: 'c2000000-0000-4000-8000-000000000108',
  severBlocked: 'c2000000-0000-4000-8000-000000000109',
  // notifications design §9: the English desk customer of the e-mail scenarios (written by `customers.seed.ts`).
  johnSmith: 'c2000000-0000-4000-8000-000000000205',
  // customer-data-gdpr design §9 (ADR draft G): Erika Mazalová's two profiles (written by `identities.seed.ts`).
  jihErase: 'c2000000-0000-4000-8000-000000000110',
  severErase: 'c2000000-0000-4000-8000-000000000111',
} as const

/**
 * Fixed ids of the customers seed (customers design §10.1, written by `customers.seed.ts`): the Novák family's desk
 * profiles beside the test customer and the walk-in, the desk twin of test-customer-dup, Eva Svobodová's staff note and
 * the expired support grant.
 */
export const CUSTOMER_IDS = {
  jiriNovak: 'c2000000-0000-4000-8000-000000000301',
  martaNovakova: 'c2000000-0000-4000-8000-000000000302',
  janNovak: 'c2000000-0000-4000-8000-000000000303',
  pavelNovak: 'c2000000-0000-4000-8000-000000000304',
  martinNovak: 'c2000000-0000-4000-8000-000000000305',
  tomasNovak: 'c2000000-0000-4000-8000-000000000306',
  lukasNovak: 'c2000000-0000-4000-8000-000000000307',
  hanaNovakova: 'c2000000-0000-4000-8000-000000000308',
  lenkaNovakova: 'c2000000-0000-4000-8000-000000000309',
  katerinaNovakova: 'c2000000-0000-4000-8000-000000000310',
  petraNovakova: 'c2000000-0000-4000-8000-000000000311',
  lucieNovakova: 'c2000000-0000-4000-8000-000000000312',
  /** "Tomáš Černý": the desk profile sharing its phone with test-customer-dup (`PEOPLE_IDS.jihDup`). */
  tomasCernyDesk: 'c2000000-0000-4000-8000-000000000313',
  evaNote: 'c4000000-0000-4000-8000-000000000001',
  expiredSupportGrant: 'c5000000-0000-4000-8000-000000000001',
} as const

/**
 * Fixed ids of the reception seed (reception-calendar design §10, written by `reception.seed.ts`): its desk profiles
 * (Karel Svoboda for the move, the fillers of the busy day and the Tenis week), Eva Svobodová's second staff note, the
 * Monday booking a move re-prices and the live online hold. The day and week bookings are `bec00000-…` by position.
 */
export const RECEPTION_IDS = {
  karelSvoboda: 'c2000000-0000-4000-8000-000000000401',
  ondrejMaly: 'c2000000-0000-4000-8000-000000000402',
  lucieHorakova: 'c2000000-0000-4000-8000-000000000403',
  filipKral: 'c2000000-0000-4000-8000-000000000404',
  terezaBenesova: 'c2000000-0000-4000-8000-000000000405',
  davidProchazka: 'c2000000-0000-4000-8000-000000000406',
  veronikaKucerova: 'c2000000-0000-4000-8000-000000000407',
  jakubVesely: 'c2000000-0000-4000-8000-000000000408',
  evaCashNote: 'c4000000-0000-4000-8000-000000000002',
  karelMonday: 'bec00000-0000-4000-8000-000000010001',
  liveHold: 'bec00000-0000-4000-8000-000000010002',
} as const

/**
 * Fixed ids of the check-in seed (check-in design §9 and plan P1, written by `check-in.seed.ts`): its desk profiles, the
 * jih scenarios K1–K6 (K4 is one order of two courts), the sever scenarios S1–S3 and jih's seeded kiosk.
 */
export const CHECK_IN_IDS = {
  vojtechBenes: 'c2000000-0000-4000-8000-000000000501',
  filipNovotny: 'c2000000-0000-4000-8000-000000000502',
  lenkaMarkova: 'c2000000-0000-4000-8000-000000000503',
  annaHorvathova: 'c2000000-0000-4000-8000-000000000504',
  k1: 'bec10000-0000-4000-8000-000000000001',
  k2: 'bec10000-0000-4000-8000-000000000002',
  k3: 'bec10000-0000-4000-8000-000000000003',
  k4Kurt3: 'bec10000-0000-4000-8000-000000000004',
  k4Kurt4: 'bec10000-0000-4000-8000-000000000005',
  k5: 'bec10000-0000-4000-8000-000000000006',
  k6: 'bec10000-0000-4000-8000-000000000007',
  s1: 'bec10000-0000-4000-8000-000000000101',
  s2: 'bec10000-0000-4000-8000-000000000102',
  s3: 'bec10000-0000-4000-8000-000000000103',
  kiosk: 'ce000000-0000-4000-8000-000000000001',
} as const

/** Fixed ids of the student-status seed (written by `student-status.seed.ts`). */
export const STUDENT_STATUS_IDS = {
  lucieKralova: 'c2000000-0000-4000-8000-000000000601',
} as const

/** Fixed ids of the e-mail scenarios' bookings (notifications design §9, written by `notifications.seed.ts`). */
export const NOTIFICATION_IDS = {
  eva: 'bec20000-0000-4000-8000-000000000001',
  john: 'bec20000-0000-4000-8000-000000000002',
  walkIn: 'bec20000-0000-4000-8000-000000000003',
  sever: 'bec20000-0000-4000-8000-000000000004',
} as const

/**
 * Fixed ids of the benefit-card scenarios (benefit-cards design §9, written by `benefit-cards.seed.ts`): the desk
 * profiles, the Firemní benefit provider and C1–C6 (C4 is one order of two courts). Last month's visits and
 * no-shows are `bec30000-…` by position.
 */
export const BENEFIT_IDS = {
  radekBenes: 'c2000000-0000-4000-8000-000000000701',
  alenaDuskova: 'c2000000-0000-4000-8000-000000000702',
  companyProvider: 'be000000-0000-4000-8000-000000000001',
  c1: 'bec30000-0000-4000-8000-000000000001',
  c2: 'bec30000-0000-4000-8000-000000000002',
  c3: 'bec30000-0000-4000-8000-000000000003',
  c4Kurt1: 'bec30000-0000-4000-8000-000000000004',
  c4Kurt2: 'bec30000-0000-4000-8000-000000000005',
  c5: 'bec30000-0000-4000-8000-000000000006',
  c6: 'bec30000-0000-4000-8000-000000000007',
} as const

/**
 * Fixed ids of the audit log's seed (centre-administration design §9, written by `audit-log.seed.ts`): the desk customer
 * of its bookings, the bookings its rows are about, and Jakub Bývalý's Keycloak subject, which no realm user has (the
 * realm's staff subjects end 201–206). He is deactivated, so nobody signs in as him.
 */
export const AUDIT_LOG_IDS = {
  radekSimek: 'c2000000-0000-4000-8000-000000000801',
  noShow: 'bec40000-0000-4000-8000-000000000001',
  waived: 'bec40000-0000-4000-8000-000000000002',
  moved: 'bec40000-0000-4000-8000-000000000003',
  byJakub: 'bec40000-0000-4000-8000-000000000004',
  jakubSubject: '00000000-0000-4000-8000-000000000207',
} as const

/**
 * Fixed ids of the customer-data scenarios (customer-data-gdpr design §9, written by `customer-data.seed.ts`): Erika
 * Mazalová's merged duplicate, notes, watches and bookings, the three old desk customers and the anonymised profile, whose
 * nine past bookings are `bec50000-…` by position.
 */
export const CUSTOMER_DATA_IDS = {
  erikaDuplicate: 'c2000000-0000-4000-8000-000000000901',
  karelStary: 'c2000000-0000-4000-8000-000000000902',
  marieStala: 'c2000000-0000-4000-8000-000000000903',
  pavelPrihlaseny: 'c2000000-0000-4000-8000-000000000904',
  anonymised: 'c2000000-0000-4000-8000-000000000905',
  erikaNote: 'c4000000-0000-4000-8000-000000000003',
  erikaDeletedNote: 'c4000000-0000-4000-8000-000000000004',
  erikaWatch: 'bf000000-0000-4000-8000-000000000001',
  erikaDeletedWatch: 'bf000000-0000-4000-8000-000000000002',
  erikaCheckedIn: 'bec50000-0000-4000-8000-000000000001',
  erikaPlayed: 'bec50000-0000-4000-8000-000000000002',
  erikaNoShow: 'bec50000-0000-4000-8000-000000000003',
  erikaUpcoming: 'bec50000-0000-4000-8000-000000000004',
  erikaSever: 'bec50000-0000-4000-8000-000000000005',
  karelBooking: 'bec50000-0000-4000-8000-000000000006',
  marieBooking: 'bec50000-0000-4000-8000-000000000007',
  pavelBooking: 'bec50000-0000-4000-8000-000000000008',
} as const

/**
 * Fixed ids of the credit seed (credit design §10, written by `credit.seed.ts`): the desk people of CRD-5 and BKG-13, and
 * the bookings their money stands on. An order is the booking's id with the prefix `cc5e`.
 */
export const CREDIT_IDS = {
  /** 500 Kč, the warning due at the next `credit-expiry`. */
  warningDue: 'c2000000-0000-4000-8000-000000001001',
  /** 500 Kč lapsed: balance 0, restorable. */
  lapsed: 'c2000000-0000-4000-8000-000000001002',
  /** 300 Kč, warned 31 days ago: lapses at the next `credit-expiry`. */
  lapsesNext: 'c2000000-0000-4000-8000-000000001003',
  /** 200 Kč, no e-mail, so never warned and never lapsed. */
  noEmail: 'c2000000-0000-4000-8000-000000001004',
  /** 100 Kč against a 400 Kč fee. */
  smallBalance: 'c2000000-0000-4000-8000-000000001005',
  customerSquash: 'cc500000-0000-4000-8000-000000000001',
  customerBadminton: 'cc500000-0000-4000-8000-000000000002',
  customerCancelled: 'cc500000-0000-4000-8000-000000000003',
  customerMixed: 'cc500000-0000-4000-8000-000000000004',
  evaBooking: 'cc500000-0000-4000-8000-000000000005',
  evaAddOns: 'cc500000-0000-4000-8000-000000000006',
  debtNoShow: 'cc500000-0000-4000-8000-000000000007',
} as const

/**
 * Fixed ids of the products seed (passes design §12, written by `products.seed.ts`). The holdings themselves are born from
 * sales, as the app's are, so read them by their holder. A booking's order is its id with the prefix `ab5e`.
 */
export const PRODUCT_IDS = {
  sauna: 'ab700000-0000-4000-8000-000000000001',
  /** The buyer of `JARO20`'s 49 past uses. */
  monikaVrbova: 'c2000000-0000-4000-8000-000000001101',
  mix8: 'ab100000-0000-4000-8000-000000000001',
  squash10: 'ab100000-0000-4000-8000-000000000002',
  padelRano8: 'ab100000-0000-4000-8000-000000000003',
  /** Sold at 1 800 Kč, repriced to 2 000 Kč afterwards. */
  mix8Next: 'ab100000-0000-4000-8000-000000000004',
  /** Archived, and sold: test-customer's expired pass. */
  squash5Archived: 'ab100000-0000-4000-8000-000000000005',
  membershipYear: 'ab100000-0000-4000-8000-000000000011',
  membershipMonth: 'ab100000-0000-4000-8000-000000000012',
  voucher500: 'ab100000-0000-4000-8000-000000000021',
  voucher1000: 'ab100000-0000-4000-8000-000000000022',
  voucher2000: 'ab100000-0000-4000-8000-000000000023',
  severPass: 'ab100000-0000-4000-8000-000000000101',
  severVoucher: 'ab100000-0000-4000-8000-000000000102',
  jaroRule: 'ab200000-0000-4000-8000-000000000001',
  letoRule: 'ab200000-0000-4000-8000-000000000002',
  jaroCode: 'ab300000-0000-4000-8000-000000000001',
  letoCode: 'ab300000-0000-4000-8000-000000000002',
  /** test-customer's two played Squash courts on Mix 8. */
  mixPlayed1: 'ab500000-0000-4000-8000-000000000001',
  mixPlayed2: 'ab500000-0000-4000-8000-000000000002',
  /** test-customer's three played Squash courts on the expired pass. */
  expiredPlayed1: 'ab500000-0000-4000-8000-000000000011',
  expiredPlayed2: 'ab500000-0000-4000-8000-000000000012',
  expiredPlayed3: 'ab500000-0000-4000-8000-000000000013',
  /** test-customer's future Badminton, 400 Kč paid with the voucher today. */
  voucherBooking: 'ab500000-0000-4000-8000-000000000021',
  /** test-customer-trusted's two played half hours on the membership's free time. */
  freePlayed1: 'ab500000-0000-4000-8000-000000000031',
  freePlayed2: 'ab500000-0000-4000-8000-000000000032',
  /** Eva Svobodová's future Squash on Squash 10×, so that pass refuses a void. */
  evaUpcoming: 'ab500000-0000-4000-8000-000000000041',
} as const
