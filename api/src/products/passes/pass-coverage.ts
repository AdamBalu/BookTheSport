/*
 * What a pass covers (PAS-2, passes design §2.2), pure. A court is covered whole or not at all, walked in display order;
 * add-ons are never covered, so `playMinor` is the court's current court time, surcharge and discount lines.
 */

/** One court of an order. `key` is whatever the caller tells courts apart by: a booking or a resource id. */
export interface CoverageCourt {
  key: string
  minutes: number
  playMinor: number
  totalMinor: number
  settledByOthersMinor: number
}

interface CoveredCourt {
  key: string
  uses: number
  coveredMinor: number
}

export interface PassCoverage {
  courts: CoveredCourt[]
  usesNeeded: number
  coveredMinor: number
  remainderMinor: number
}

/** 60 minutes at 60 per use draws 1, 90 draws 2. */
export const usesFor = (minutes: number, minutesPerUse: number): number => Math.ceil(minutes / minutesPerUse)

/**
 * Each court takes its uses if enough are left; one that doesn't fit is skipped and the walk goes on, so a shorter later
 * court can still fit. A court with nothing left to cover draws nothing. The rest of the order is the remainder.
 */
export function passCoverage(
  courts: readonly CoverageCourt[],
  { minutesPerUse, usesLeft }: { minutesPerUse: number; usesLeft: number },
): PassCoverage {
  const covered: CoveredCourt[] = []
  let left = usesLeft
  let open = 0
  for (const court of courts) {
    const due = court.totalMinor - court.settledByOthersMinor
    open += due
    const coveredMinor = Math.min(court.playMinor, due)
    const uses = usesFor(court.minutes, minutesPerUse)
    if (coveredMinor <= 0 || uses > left) continue
    covered.push({ key: court.key, uses, coveredMinor })
    left -= uses
  }
  const coveredMinor = covered.reduce((sum, court) => sum + court.coveredMinor, 0)
  return { courts: covered, usesNeeded: usesLeft - left, coveredMinor, remainderMinor: open - coveredMinor }
}

/**
 * A pass's value per use (passes design §2.2): the price over all its uses, rounded down, the same for every service. A
 * pass with no uses, which the catalogue refuses, holds value 0.
 */
export const valuePerUseOf = (priceMinor: number, uses: number): number =>
  uses === 0 ? 0 : Math.floor(priceMinor / uses)

/**
 * The value of a draw: a use that leaves the whole pass at 0 uses takes what is left on its account, so a price that does
 * not divide evenly never strands a haléř (E18). Goodwill uses bring no value, so a draw never takes more than is there.
 */
export function drawValue(input: {
  uses: number
  valuePerUseMinor: number
  usesLeftAfter: number
  balanceMinor: number
}): number {
  const { uses, valuePerUseMinor, usesLeftAfter, balanceMinor } = input
  return usesLeftAfter === 0 ? balanceMinor : Math.min(uses * valuePerUseMinor, balanceMinor)
}

/** One row of an allowance's history, as `adjustmentLedger` reads it. */
interface UseRow {
  kind: string
  delta: number
  reason: string | null
}

/**
 * What an allowance's `adjust`s have done, walked in order (review M3): `unbacked` uses were added with no value behind
 * them, and `undoable` uses were drawn with no booking and may yet be undone with their value. Only `recording_error` up
 * undoes such a draw; a played court's use comes back through its booking, never here. Goodwill, or anything added beyond
 * a mistake, is unbacked, and a correction down takes those first.
 */
export function adjustmentLedger(rows: readonly UseRow[]): { unbacked: number; undoable: number } {
  let unbacked = 0
  let undoable = 0
  for (const { kind, delta, reason } of rows) {
    if (kind === 'desk_visit') undoable -= delta
    if (kind !== 'adjustment') continue
    if (delta > 0) {
      const undone = reason === 'recording_error' ? Math.min(delta, undoable) : 0
      undoable -= undone
      unbacked += delta - undone
    } else {
      const taken = Math.min(0 - delta, unbacked)
      unbacked -= taken
      undoable += 0 - delta - taken
    }
  }
  return { unbacked, undoable }
}
