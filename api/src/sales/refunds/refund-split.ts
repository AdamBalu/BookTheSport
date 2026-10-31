import { BookingStatus, DuePartPurpose, RefundStatus, RefundTarget, Tender } from '../../../generated/prisma'
import type { RefundInitiator, RefundSplit } from '../settlement/settlement.port'

/** Money a payment still has on one due part and booking: the walk's input, newest payment first. */
export interface RemainingPart {
  paymentId: string
  tender: Tender
  orderId: string
  orderDuePartId: string
  bookingId: string | null
  purpose: DuePartPurpose
  bookingStatus: BookingStatus | null
  remainingMinor: number
}

/** One share of a refund, where the money was settled. */
type RefundShare = Pick<RemainingPart, 'orderDuePartId' | 'purpose'> & { amountMinor: number }

/** One `Refund`: of one payment, on one order and booking (payments design §2.7). */
export interface RefundSlice {
  paymentId: string
  tender: Tender
  orderId: string
  bookingId: string | null
  bookingStatus: BookingStatus | null
  amountMinor: number
  shares: RefundShare[]
}

/** What the walk found. `unbackedMinor` has no `Payment` behind it: imported money (migration I14) or a provider's. */
export interface RefundWalk {
  slices: RefundSlice[]
  unbackedMinor: number
}

/** What refunding one tender's money does, row by row of payments design §2.7. */
interface TenderRefund {
  /** The `Refund`'s status when it goes back the way it came. */
  status: RefundStatus
  /** The drawer hands back a rounded sum (plan P13). */
  rounds: boolean
  /** Who may send it back the way it came. */
  initiators: readonly RefundInitiator[]
  /** Whether it may go to the customer's credit instead. */
  toCredit: boolean
  /** Where a preview lists it. */
  bucket: keyof RefundSplit | null
}

/** Exhaustive: a new tender does not compile until it says what its refund does (credit design §8.1). */
export function tenderRefund(tender: Tender): TenderRefund {
  switch (tender) {
    case Tender.gateway:
      return {
        status: RefundStatus.pending,
        rounds: false,
        initiators: ['staff', 'customer', 'system'],
        toCredit: true,
        bucket: 'gatewayMinor',
      }
    case Tender.cash:
      return { status: RefundStatus.accepted, rounds: true, initiators: ['staff'], toCredit: true, bucket: 'cashMinor' }
    case Tender.card_terminal:
      return {
        status: RefundStatus.accepted,
        rounds: false,
        initiators: ['staff'],
        toCredit: true,
        bucket: 'terminalMinor',
      }
    case Tender.credit:
      // Refused until the credit card fills in this row (credit C4): nobody may, whatever the target.
      return { status: RefundStatus.accepted, rounds: false, initiators: [], toCredit: false, bucket: null }
    case Tender.voucher:
      // Refused until the passes card says what a voucher's money does (V5).
      return { status: RefundStatus.accepted, rounds: false, initiators: [], toCredit: false, bucket: null }
  }
}

/** Whether this initiator may send this money to this target (`canRefund`, payments design §2.7). */
export function mayServe(tenders: readonly Tender[], target: RefundTarget, initiator: RefundInitiator): boolean {
  return tenders.every((tender) => {
    const row = tenderRefund(tender)
    return target === RefundTarget.credit ? row.toCredit && initiator !== 'system' : row.initiators.includes(initiator)
  })
}

/**
 * Takes `amountMinor` from the parts in the order given, newest money first, and folds what it took into one slice per
 * payment, order and booking. What the parts cannot cover comes back as `unbackedMinor`, never as an invented refund.
 */
export function walkParts(parts: readonly RemainingPart[], amountMinor: number): RefundWalk {
  const slices = new Map<string, RefundSlice>()
  let left = amountMinor
  for (const part of parts) {
    if (left === 0) break
    const take = Math.min(left, part.remainingMinor)
    if (take <= 0) continue
    left -= take
    const key = [part.paymentId, part.orderId, part.bookingId ?? ''].join('|')
    const slice = slices.get(key) ?? {
      paymentId: part.paymentId,
      tender: part.tender,
      orderId: part.orderId,
      bookingId: part.bookingId,
      bookingStatus: part.bookingStatus,
      amountMinor: 0,
      shares: [],
    }
    slice.amountMinor += take
    slice.shares.push({ orderDuePartId: part.orderDuePartId, purpose: part.purpose, amountMinor: take })
    slices.set(key, slice)
  }
  return { slices: [...slices.values()], unbackedMinor: left }
}

/** A refund by the tender of the money behind it, as the previews show it (payments design §4). */
export function splitByTender(slices: readonly RefundSlice[]): RefundSplit {
  const split: RefundSplit = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0 }
  for (const slice of slices) {
    const { bucket } = tenderRefund(slice.tender)
    if (bucket !== null) split[bucket] += slice.amountMinor
  }
  return split
}
