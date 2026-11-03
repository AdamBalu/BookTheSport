import { BookingStatus, DuePartPurpose, RefundStatus, RefundTarget, Tender } from '../../../generated/prisma'
import type { RefundInitiator, RefundSplit } from '../settlement/settlement.port'

/** Settled money no `Payment` backs because the old system took it (data-migration design §7.4). */
export const IMPORTED_MONEY = 'imported'

/** Voucher money whose voucher can no longer spend it: past its date, or voided (passes design §5). */
export const DEAD_VOUCHER_MONEY = 'dead_voucher'

/** What the money behind a refund was. */
export type RefundMoney = Tender | typeof IMPORTED_MONEY | typeof DEAD_VOUCHER_MONEY

/** Money still on one due part and booking: the walk's input, newest first, imported money last. */
export interface RemainingPart {
  paymentId: string | null
  tender: RefundMoney
  orderId: string
  orderDuePartId: string
  bookingId: string | null
  purpose: DuePartPurpose
  /** A debt the import loaded (`DEBT_SEQ_FROM`): never booked as revenue here, so a refund reopens it (review 2, finding 2). */
  importedDebt: boolean
  bookingStatus: BookingStatus | null
  remainingMinor: number
}

/** One share of a refund, where the money was settled. */
type RefundShare = Pick<RemainingPart, 'orderDuePartId' | 'purpose' | 'importedDebt'> & { amountMinor: number }

/** One `Refund`: of one payment, on one order and booking (payments design §2.7). */
export interface RefundSlice {
  paymentId: string | null
  tender: RefundMoney
  orderId: string
  bookingId: string | null
  bookingStatus: BookingStatus | null
  amountMinor: number
  shares: RefundShare[]
}

/** What the walk found. `unbackedMinor` is money the centre never held: a benefit provider's. */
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
  /** It goes to credit whatever was asked: credit money never reaches a tender (credit design §2.4). */
  onlyToCredit: boolean
  /** It goes back where it came from whatever was asked: voucher money never leaves as cash (passes design §5). */
  onlyBack: boolean
  /** Where a preview lists it. */
  bucket: keyof RefundSplit | null
}

const BACK_TO_CREDIT: TenderRefund = {
  status: RefundStatus.accepted,
  rounds: false,
  initiators: ['staff', 'customer'],
  toCredit: true,
  onlyToCredit: true,
  onlyBack: false,
  bucket: null,
}

/** Exhaustive: a new tender does not compile until it says what its refund does (credit design §8.1). */
export function tenderRefund(tender: RefundMoney): TenderRefund {
  switch (tender) {
    case Tender.gateway:
      return {
        status: RefundStatus.pending,
        rounds: false,
        initiators: ['staff', 'customer', 'system'],
        toCredit: true,
        onlyToCredit: false,
        onlyBack: false,
        bucket: 'gatewayMinor',
      }
    case Tender.cash:
      return {
        status: RefundStatus.accepted,
        rounds: true,
        initiators: ['staff'],
        toCredit: true,
        onlyToCredit: false,
        onlyBack: false,
        bucket: 'cashMinor',
      }
    case Tender.card_terminal:
      return {
        status: RefundStatus.accepted,
        rounds: false,
        initiators: ['staff'],
        toCredit: true,
        onlyToCredit: false,
        onlyBack: false,
        bucket: 'terminalMinor',
      }
    case Tender.credit:
    case IMPORTED_MONEY:
    case DEAD_VOUCHER_MONEY:
      return BACK_TO_CREDIT
    case Tender.voucher:
      return {
        status: RefundStatus.accepted,
        rounds: false,
        initiators: ['staff', 'customer'],
        toCredit: true,
        onlyToCredit: false,
        onlyBack: true,
        bucket: 'voucherMinor',
      }
  }
}

/** Whether this initiator may send this money to this target (`canRefund`, payments design §2.7). */
export function mayServe(tenders: readonly RefundMoney[], target: RefundTarget, initiator: RefundInitiator): boolean {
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
    const key = [part.paymentId ?? '', part.orderId, part.bookingId ?? ''].join('|')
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
    slice.shares.push({
      orderDuePartId: part.orderDuePartId,
      purpose: part.purpose,
      importedDebt: part.importedDebt,
      amountMinor: take,
    })
    slices.set(key, slice)
  }
  return { slices: [...slices.values()], unbackedMinor: left }
}

/** How much of one share a refund may take: the part of a payment that found nothing left to settle. */
export interface ShareCap {
  orderDuePartId: string
  bookingId: string | null
  amountMinor: number
}

/** The parts held to these shares, so a walk takes the surplus where it is and never from money that did settle. */
export function capToShares(parts: readonly RemainingPart[], caps: readonly ShareCap[]): RemainingPart[] {
  return parts.map((part) => {
    const cap = caps.find((c) => c.orderDuePartId === part.orderDuePartId && c.bookingId === part.bookingId)
    return { ...part, remainingMinor: Math.min(part.remainingMinor, cap?.amountMinor ?? 0) }
  })
}

/** A refund by the tender of the money behind it, as the previews show it (payments design §4). */
export function splitByTender(slices: readonly RefundSlice[]): RefundSplit {
  const split: RefundSplit = {
    gatewayMinor: 0,
    cashMinor: 0,
    terminalMinor: 0,
    voucherMinor: 0,
    creditMinor: 0,
    importedMinor: 0,
  }
  for (const slice of slices) {
    split[tenderRefund(slice.tender).bucket ?? 'creditMinor'] += slice.amountMinor
    if (slice.tender === IMPORTED_MONEY) split.importedMinor += slice.amountMinor
  }
  return split
}
