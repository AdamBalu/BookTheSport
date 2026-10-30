import { createHash } from 'node:crypto'

/** One court of an order as its quote priced it. */
export interface CourtQuoteRef {
  resourceId: string
  /** The court's own window (owner 2026-10-30: each court of an order may have its own time). */
  startsAt: Date
  minutes: number
  fingerprint: string
  totalMinor: number
}

/**
 * The fingerprint of an order's price (customer-booking design §18.3, extends ADR-0043): for one court the court
 * quote's own fingerprint, unchanged; for several, sha256 of the canonical JSON `{ v, kind, currency, courts, totalMinor }`
 * with the courts in display order, each with its start (ISO) and minutes. Each court fingerprint covers every line of
 * its court, so the order fingerprint covers every line and every court's time of the order. Pure (depcruise
 * `pricing-engine-pure`): online orders (booking) and desk orders (`POST /pricing/desk-quotes`, reception-calendar)
 * share it; booking reaches it through `pricing-quote.service.ts`.
 */
export function orderFingerprint(currency: string, courts: readonly CourtQuoteRef[]): string {
  const [first] = courts
  if (!first) throw new Error('An order has at least one court.')
  if (courts.length === 1) return first.fingerprint
  const canonical = {
    v: 2,
    kind: 'order',
    currency,
    courts: courts.map(({ resourceId, startsAt, minutes, fingerprint }) => ({
      resourceId,
      startsAt: startsAt.toISOString(),
      minutes,
      fingerprint,
    })),
    totalMinor: courts.reduce((total, court) => total + court.totalMinor, 0),
  }
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}
