import { createHash } from 'node:crypto'

/** One court of an order as its quote priced it. */
export interface CourtQuoteRef {
  resourceId: string
  fingerprint: string
  totalMinor: number
}

/**
 * The fingerprint of an order's price (customer-booking design §18.3, extends ADR-0043): for one court the court
 * quote's own fingerprint, unchanged; for several, sha256 of the canonical JSON `{ v, kind, currency, courts, totalMinor }`
 * with the courts in display order. Each court fingerprint covers every line of its court, so the order fingerprint
 * covers every line of the order. Pure (depcruise `booking-order-fingerprint-pure`).
 */
export function orderFingerprint(currency: string, courts: readonly CourtQuoteRef[]): string {
  const [first] = courts
  if (!first) throw new Error('An order has at least one court.')
  if (courts.length === 1) return first.fingerprint
  const canonical = {
    v: 1,
    kind: 'order',
    currency,
    courts: courts.map(({ resourceId, fingerprint }) => ({ resourceId, fingerprint })),
    totalMinor: courts.reduce((total, court) => total + court.totalMinor, 0),
  }
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}
