/*
 * Where a sum of money goes (payments design §2.4, §18.5): allocated once, at posting, and stored as a fact, so a later
 * move or a sibling's cancellation never re-walks history. Pure: no Nest, no Prisma.
 */

/** What is outstanding of one booking's share of a due part, in display order. */
export interface OutstandingShare {
  orderId: string
  duePartId: string
  bookingId: string | null
  outstandingMinor: number
}

/** A sum asked for: of one booking's share when it names one, else of the due part's shares in display order. */
export interface ItemToAllocate {
  duePartId: string
  bookingId: string | null
  amountMinor: number
}

/** A sum on one booking's share of a due part: a `PaymentPart`, before it is written. */
export interface AllocatedPart {
  orderId: string
  orderDuePartId: string
  bookingId: string | null
  amountMinor: number
}

const sameShare = (a: AllocatedPart, share: OutstandingShare): boolean =>
  a.orderDuePartId === share.duePartId && a.bookingId === share.bookingId

/** Each item up to what its shares still owe; null when an item asks for more than that. */
export function allocateItems(
  items: readonly ItemToAllocate[],
  shares: readonly OutstandingShare[],
): AllocatedPart[] | null {
  const left = shares.map((share) => ({ ...share }))
  const parts: AllocatedPart[] = []
  for (const item of items) {
    let wanted = item.amountMinor
    for (const share of left) {
      if (share.duePartId !== item.duePartId) continue
      if (item.bookingId !== null && share.bookingId !== item.bookingId) continue
      const amountMinor = Math.min(wanted, share.outstandingMinor)
      if (amountMinor === 0) continue
      share.outstandingMinor -= amountMinor
      wanted -= amountMinor
      const part = parts.find((candidate) => sameShare(candidate, share))
      if (part) part.amountMinor += amountMinor
      else
        parts.push({
          orderId: share.orderId,
          orderDuePartId: share.duePartId,
          bookingId: share.bookingId,
          amountMinor,
        })
    }
    if (wanted > 0) return null
  }
  return parts
}

/** The parts cut across the tenders in their order, each tender's slices adding up to its sum. Σ parts = Σ sums. */
export function splitAcrossTenders(parts: readonly AllocatedPart[], sums: readonly number[]): AllocatedPart[][] {
  const left = parts.map((part) => ({ ...part }))
  return sums.map((sum) => {
    const slices: AllocatedPart[] = []
    let wanted = sum
    for (const part of left) {
      const amountMinor = Math.min(wanted, part.amountMinor)
      if (amountMinor === 0) continue
      part.amountMinor -= amountMinor
      wanted -= amountMinor
      slices.push({ ...part, amountMinor })
    }
    return slices
  })
}
