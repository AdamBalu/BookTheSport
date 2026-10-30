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
