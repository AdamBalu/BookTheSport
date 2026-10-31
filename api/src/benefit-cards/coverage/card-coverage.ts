/**
 * What cards cover (benefit-cards design §2.3, ADR-0052): pure, the one source of every coverage figure (XC-8). Coverage
 * applies pro rata to the booking's play, never to add-ons, half-up once per booking, so a sum never drifts and full
 * coverage gives exactly `playMinor`.
 */

/** One booking as coverage sees it. Booking builds it; this module imports nothing from sales. */
export interface CoverageCourt {
  /** Null while only priced: a price has no booking yet. */
  bookingId: string | null
  resourceId: string
  minutes: number
  /** The current revision's court-time and surcharge lines. Add-ons stay out: extras the customer chose, not play. */
  playMinor: number
  /** The current revision's whole price. */
  totalMinor: number
  /** What other settlements already hold; caps coverage (0 until Payments, design §7.2). */
  settledByOthersMinor: number
}

/** What a number of cards covers on one booking. */
export interface CourtCoverage {
  bookingId: string | null
  resourceId: string
  cards: number
  coveredMinutes: number
  coveredMinor: number
  remainderMinor: number
}

/** No more cards than the court time needs. */
export function maxCards(minutes: number, minutesPerCard: number): number {
  return Math.ceil(minutes / minutesPerCard)
}

/** `numerator / denominator` rounded half up, in integer arithmetic. */
function divideHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator))
}

export function coverageOf(court: CoverageCourt, cards: number, minutesPerCard: number): CourtCoverage {
  const coveredMinutes = Math.min(cards * minutesPerCard, court.minutes)
  const proRata = coveredMinutes === 0 ? 0 : divideHalfUp(court.playMinor * coveredMinutes, court.minutes)
  const coveredMinor = Math.max(0, Math.min(proRata, court.totalMinor - court.settledByOthersMinor))
  return {
    bookingId: court.bookingId,
    resourceId: court.resourceId,
    cards,
    coveredMinutes,
    coveredMinor,
    remainderMinor: court.totalMinor - coveredMinor,
  }
}

/**
 * One number for the order: walks the courts in the order given (display order, the one `settledByBooking` allocates
 * in), each taking what it can use. It runs once, at confirmation; from then on each booking owns its share.
 */
export function allocateCards(
  courts: readonly CoverageCourt[],
  cards: number,
  minutesPerCard: number,
): CourtCoverage[] {
  let left = cards
  return courts.map((court) => {
    const share = Math.min(left, maxCards(court.minutes, minutesPerCard))
    left -= share
    return coverageOf(court, share, minutesPerCard)
  })
}

/** One row per possible count, 0 to the maximum, so the desk's stepper needs no request and computes nothing. */
export function coverageOptions(court: CoverageCourt, minutesPerCard: number): CourtCoverage[] {
  const rows = maxCards(court.minutes, minutesPerCard) + 1
  return Array.from({ length: rows }, (_, cards) => coverageOf(court, cards, minutesPerCard))
}
