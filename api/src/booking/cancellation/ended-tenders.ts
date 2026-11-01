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

/** Fee 0: the uses come back. Any fee above 0: they stay drawn, since a fraction of a use does not exist. */
export const usesComeBack = (feeMinor: number): boolean => feeMinor === 0

export function endedTenders({ settledMinor, feeMinor, passMinor, passUses }: EndedTendersInput): EndedTenders {
  const back = usesComeBack(feeMinor)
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
