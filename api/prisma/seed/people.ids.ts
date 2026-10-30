/**
 * Fixed ids of seeded customer profiles that later seeds and specs address directly (pricing design §8): the test
 * customer's jih profile (written by `identities.seed.ts`) and the desk profile Eva Svobodová (written by
 * `pricing.seed.ts`; student-status reuses her).
 */
export const PEOPLE_IDS = {
  jihCustomer: 'c2000000-0000-4000-8000-000000000101',
  evaSvobodova: 'c2000000-0000-4000-8000-000000000203',
} as const
