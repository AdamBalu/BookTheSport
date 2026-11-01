/*
 * What ending a booking does to its tenders (passes design §5), pure: the customer's preview, the staff's previews and
 * the actions all read this one function, so what was shown is what happens. A use is whole, so `settled − fee` no longer
 * says what goes back.
 */

export interface EndedTendersInput {
  /** `S`: everything settled on the booking, the pass's covered amount included. */
  settledMinor: number
  /** `F`: the fee charged, after any waiver. */
  feeMinor: number
  /** `P`: what the pass settled, the covered amount and not the uses' value. */
  passMinor: number
  /** The uses the booking stands on. */
  passUses: number
  /** Their pass is voided or past its last day: nothing can come back onto it, and the use stays earned. */
  passDead: boolean
}

export interface EndedTenders {
  /** What the kept uses meet the fee with. */
  keptMinor: number
  refundTotalMinor: number
  /** Comes back as uses, never as money. */
  passReturnedMinor: number
  /** What goes through the refund walk: the only figure `refund` ever receives. */
  walkRefundMinor: number
  passUsesReturned: number
  passUsesKept: number
}

/**
 * Fee 0: the uses come back. Any fee above 0: they stay drawn, since a fraction of a use does not exist. Nor do they come
 * back onto a voided or expired pass, where the value could be neither spent nor voided again.
 */
export const usesComeBack = (feeMinor: number, passDead: boolean): boolean => feeMinor === 0 && !passDead

export function endedTenders({
  settledMinor,
  feeMinor,
  passMinor,
  passUses,
  passDead,
}: EndedTendersInput): EndedTenders {
  const back = usesComeBack(feeMinor, passDead)
  const keptMinor = back ? 0 : passMinor
  const refundTotalMinor = Math.max(0, settledMinor - Math.max(feeMinor, keptMinor))
  const passReturnedMinor = back ? passMinor : 0
  return {
    keptMinor,
    refundTotalMinor,
    passReturnedMinor,
    walkRefundMinor: refundTotalMinor - passReturnedMinor,
    passUsesReturned: back ? passUses : 0,
    passUsesKept: back ? 0 : passUses,
  }
}
