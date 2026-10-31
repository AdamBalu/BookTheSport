import { Prisma } from '../../../generated/prisma'
import type { Quote } from '../../pricing/engine/pricing.types'

/** A court as a payment start priced it, in display order. */
export interface CheckoutCourt {
  bookingId: string
  cards: number
  coveredMinor: number
  quote: Quote
}

/**
 * What a payment was started on (payments design §2.5): `Payment.checkoutSnapshot`, ids, counts, minor amounts and the
 * price as shown, no personal data. The trace stays on the booking. `confirmPaid` declares the cards from it, and a
 * reload shows it instead of re-quoting.
 */
export interface CheckoutSnapshot {
  totalMinor: number
  benefit: { providerId: string; minutesPerCard: number } | null
  courts: (Omit<CheckoutCourt, 'quote'> & { quote: Omit<Quote, 'trace'> })[]
}

export const snapshotOf = (stored: Prisma.JsonValue): CheckoutSnapshot => {
  if (stored === null) throw new Error('A payment of a held order is born with its snapshot.')
  return stored as unknown as CheckoutSnapshot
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
