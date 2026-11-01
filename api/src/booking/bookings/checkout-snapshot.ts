import { Prisma } from '../../../generated/prisma'
import type { Quote } from '../../pricing/engine/pricing.types'
import { AllocatedPart, allocateItems, splitAcrossTenders } from '../../sales/payments/allocation'

/** A court as a payment start priced it, in display order. */
export interface CheckoutCourt {
  bookingId: string
  cards: number
  coveredMinor: number
  quote: Quote
}

/** The pass a payment reserved: what `confirmPaid` draws, court by court, never recomputed from what the pass has then. */
interface SnapshotPass {
  passId: string
  allowanceId: string
  usesNeeded: number
  courts: { bookingId: string; uses: number; coveredMinor: number }[]
}

/**
 * What a payment was started on (payments design §2.5, passes design §4.1): `Payment.checkoutSnapshot`, ids, counts, minor
 * amounts and the price as shown, no personal data and **never a code**. The trace stays on the booking. `confirmPaid`
 * declares the cards and applies the tenders from it, and a reload shows it instead of re-quoting. A court's `coveredMinor`
 * is what its cards or the pass cover.
 */
export interface CheckoutSnapshot {
  totalMinor: number
  benefit: { providerId: string; minutesPerCard: number } | null
  courts: (Omit<CheckoutCourt, 'quote'> & { quote: Omit<Quote, 'trace'> })[]
  pass: SnapshotPass | null
  voucher: { voucherId: string; amountMinor: number } | null
  discountCodeId: string | null
}

/** A live payment's hold on a pass and a voucher, in the columns every availability read subtracts (credit design §2.4). */
export interface TenderReservation {
  reservedVoucherId: string | null
  reservedVoucherMinor: number
  reservedAllowanceId: string | null
  reservedUses: number
}

export const reservationOf = ({ pass, voucher }: Pick<CheckoutSnapshot, 'pass' | 'voucher'>): TenderReservation => ({
  reservedVoucherId: voucher?.voucherId ?? null,
  reservedVoucherMinor: voucher?.amountMinor ?? 0,
  reservedAllowanceId: pass?.allowanceId ?? null,
  reservedUses: pass?.usesNeeded ?? 0,
})

/**
 * What cards or a pass leave, cut across the tenders (credit design §2.4, passes design §4.1): the courts in display order,
 * the voucher, then the draw from credit, the gateway the rest. One walk, so the parts written at the start and the draw
 * posted at `PAID` agree.
 */
export function tenderShares(
  order: { orderId: string; duePartId: string },
  courts: readonly (Pick<CheckoutCourt, 'bookingId' | 'coveredMinor'> & { quote: Pick<Quote, 'totalMinor'> })[],
  creditDrawMinor: number,
  voucherMinor = 0,
): { creditParts: AllocatedPart[]; gatewayParts: AllocatedPart[]; gatewayMinor: number } {
  const shares = courts.map((court) => ({
    ...order,
    bookingId: court.bookingId,
    outstandingMinor: court.quote.totalMinor - court.coveredMinor,
  }))
  const remainderMinor = shares.reduce((sum, share) => sum + share.outstandingMinor, 0)
  const all = allocateItems([{ duePartId: order.duePartId, bookingId: null, amountMinor: remainderMinor }], shares)
  if (!all) throw new Error('The remainder is what the courts owe.')
  const gatewayMinor = remainderMinor - voucherMinor - creditDrawMinor
  const [, creditParts = [], gatewayParts = []] = splitAcrossTenders(all, [voucherMinor, creditDrawMinor, gatewayMinor])
  return { creditParts, gatewayParts, gatewayMinor }
}

export const snapshotOf = (stored: Prisma.JsonValue): CheckoutSnapshot => {
  if (stored === null) throw new Error('A payment of a held order is born with its snapshot.')
  // A payment started before the tenders reached this route has none of the three.
  const snapshot = stored as unknown as Partial<CheckoutSnapshot> &
    Omit<CheckoutSnapshot, 'pass' | 'voucher' | 'discountCodeId'>
  return { pass: null, voucher: null, discountCodeId: null, ...snapshot }
}

/** The stored draft as priced bookings, in the rows' order. Only the answer reads them, and it reads no trace. */
export function pricedFromSnapshot<Row extends { id: string }>(
  rows: readonly Row[],
  stored: Prisma.JsonValue,
): { row: Row; quote: Quote }[] {
  const { courts } = snapshotOf(stored)
  return rows.map((row) => {
    const court = courts.find((candidate) => candidate.bookingId === row.id)
    if (!court) throw new Error(`Booking ${row.id} is not in its payment's snapshot.`)
    return { row, quote: court.quote as Quote }
  })
}
