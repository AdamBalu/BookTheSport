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
