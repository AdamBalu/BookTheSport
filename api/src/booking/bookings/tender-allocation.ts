/*
 * The tender order at checkout (passes design §4.1), pure. Step 1, the discount, is already in the prices; step 2 covers
 * courts, by a pass or by cards, never both; step 3, a voucher, takes up to what it has of what is left; steps 4 and 5
 * read `remainderMinor`.
 */

/** A court as the steps read it: its price, and what step 2 covers of it. */
export interface TenderCourt {
  key: string
  totalMinor: number
  coveredMinor: number
}

/** What is left of a court after step 2: what the voucher and the remainder walk, in display order. */
export const openMinorOf = (court: TenderCourt): number => court.totalMinor - court.coveredMinor

/** What step 3 takes, and what steps 2 and 3 leave. */
export function allocateTenders(
  courts: readonly TenderCourt[],
  voucherAvailableMinor: number,
): { voucherMinor: number; remainderMinor: number } {
  const openMinor = courts.reduce((sum, court) => sum + openMinorOf(court), 0)
  const voucherMinor = Math.min(voucherAvailableMinor, openMinor)
  return { voucherMinor, remainderMinor: openMinor - voucherMinor }
}
