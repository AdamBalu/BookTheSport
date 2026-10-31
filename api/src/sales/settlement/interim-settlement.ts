import { Injectable } from '@nestjs/common'

import { BookingStatus, DuePartPurpose, OrderLineKind, Prisma } from '../../../generated/prisma'
import { PRICE_LINE_KINDS } from '../orders/order-lines'
import { OutstandingDuePart, Settlement, TenantTx } from './settlement.port'

/**
 * What a seeded payment settled: the booking's price lines at confirmation (revision 0, reception-calendar design
 * §7.1), so a moved paid booking keeps its paid amount and the difference is outstanding.
 */
const SETTLED_LINES = { kind: { in: [...PRICE_LINE_KINDS] }, revision: 0 } satisfies Prisma.OrderLineWhereInput
/** A late cancellation's or a no-show's fee line. */
const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]

/**
 * The `SETTLEMENT` binding until the ledger core lands (customer-booking design §7.1, ADR draft B). Before Payments
 * (P2) no money moves through the app, so it never claims money it does not hold:
 * - an order is settled by Σ its booking's court-time, surcharge and add-on lines of revision 0 only when the booking
 *   ever reached `confirmed_paid` (a `BookingEvent.toStatus`; only the seed gets there), else 0, plus Σ the
 *   `coveredMinor` of its confirmed benefit-card uses (benefit-cards design §7.1): the cards the desk verified settle
 *   the booking, a pending use settles nothing;
 * - debt counts **fee** due parts past due only (a played pay-later booking cannot be paid at the desk yet, so its
 *   charge part would block every pay-later customer), per order less what each booking's own settlement
 *   (`settledByBooking`) covers of its own fee lines, so one paid court never covers a sibling's fee;
 * - credit is 0, a refund of any amount is `unsupported` (and `canRefund` says so), the hooks post nothing.
 * It reads the booking and benefit tables through Prisma only, never `src/booking` (depcruise `sales-not-to-booking`)
 * or `src/benefit-cards`.
 */
@Injectable()
export class InterimSettlement implements Settlement {
  async settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
    const settled = new Map<string, number>(orderIds.map((id) => [id, 0]))
    if (orderIds.length === 0) return settled
    const uses = await tx.benefitCardUse.findMany({
      where: { booking: { orderId: { in: [...orderIds] } }, coveredMinor: { not: null } },
      select: { coveredMinor: true, booking: { select: { orderId: true } } },
    })
    for (const use of uses)
      settled.set(use.booking.orderId, (settled.get(use.booking.orderId) ?? 0) + (use.coveredMinor ?? 0))
    const paid = await tx.booking.findMany({
      where: { orderId: { in: [...orderIds] }, events: { some: { toStatus: BookingStatus.confirmed_paid } } },
      select: { id: true },
    })
    if (paid.length === 0) return settled
    const sums = await tx.orderLine.groupBy({
      by: ['orderId'],
      where: { bookingId: { in: paid.map((b) => b.id) }, ...SETTLED_LINES },
      _sum: { amountMinor: true },
      orderBy: { orderId: 'asc' },
    })
    for (const sum of sums) settled.set(sum.orderId, (settled.get(sum.orderId) ?? 0) + (sum._sum.amountMinor ?? 0))
    return settled
  }

  /**
   * Σ a booking's own price lines when it ever reached `confirmed_paid`, else 0 (§18.5: per booking, not per order),
   * plus the `coveredMinor` of its own confirmed benefit-card use.
   */
  async settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
    const settled = new Map<string, number>(bookingIds.map((id) => [id, 0]))
    if (bookingIds.length === 0) return settled
    const uses = await tx.benefitCardUse.findMany({
      where: { bookingId: { in: [...bookingIds] }, coveredMinor: { not: null } },
      select: { bookingId: true, coveredMinor: true },
    })
    for (const use of uses) settled.set(use.bookingId, use.coveredMinor ?? 0)
    const sums = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: {
        bookingId: { in: [...bookingIds] },
        ...SETTLED_LINES,
        booking: { events: { some: { toStatus: BookingStatus.confirmed_paid } } },
      },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    for (const sum of sums)
      if (sum.bookingId !== null)
        settled.set(sum.bookingId, (settled.get(sum.bookingId) ?? 0) + (sum._sum.amountMinor ?? 0))
    return settled
  }

  async owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    return (await this.owedPastDueOf(tx, [profileId], now)).get(profileId) ?? 0
  }

  async owedPastDueOf(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<Map<string, number>> {
    const owed = new Map<string, number>(profileIds.map((id) => [id, 0]))
    if (profileIds.length === 0) return owed
    const fees = await tx.orderDuePart.groupBy({
      by: ['orderId'],
      where: {
        purpose: DuePartPurpose.fee,
        dueAt: { lte: now },
        order: { customerProfileId: { in: [...profileIds] } },
      },
      _sum: { amountMinor: true },
      orderBy: { orderId: 'asc' },
    })
    if (fees.length === 0) return owed
    const orderIds = fees.map((f) => f.orderId)
    const covered = await this.feesCovered(tx, orderIds)
    const orders = await tx.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, customerProfileId: true },
    })
    const profileOf = new Map(orders.map((order) => [order.id, order.customerProfileId]))
    for (const f of fees) {
      const profileId = profileOf.get(f.orderId)
      if (profileId === undefined) continue
      const left = Math.max(0, (f._sum.amountMinor ?? 0) - (covered.get(f.orderId) ?? 0))
      owed.set(profileId, (owed.get(profileId) ?? 0) + left)
    }
    return owed
  }

  /** Only fee parts count as debt here, so a booking's own charge share is never in `owedPastDue`: nothing to subtract. */
  async otherDebtMany(
    tx: TenantTx,
    items: readonly { bookingId: string; profileId: string }[],
    now: Date,
  ): Promise<Map<string, number>> {
    const owed = await this.owedPastDueOf(tx, [...new Set(items.map((item) => item.profileId))], now)
    return new Map(items.map((item) => [item.bookingId, owed.get(item.profileId) ?? 0]))
  }

  /** `owedPastDue` per part: what `feesCovered` takes off an order covers its fee parts in `seq` order. */
  async outstandingPastDue(tx: TenantTx, profileId: string, now: Date): Promise<OutstandingDuePart[]> {
    const parts = await tx.orderDuePart.findMany({
      where: { purpose: DuePartPurpose.fee, dueAt: { lte: now }, order: { customerProfileId: profileId } },
      select: { id: true, orderId: true, amountMinor: true },
      orderBy: [{ orderId: 'asc' }, { seq: 'asc' }],
    })
    if (parts.length === 0) return []
    const unused = await this.feesCovered(tx, [...new Set(parts.map((p) => p.orderId))])
    const outstanding: OutstandingDuePart[] = []
    for (const part of parts) {
      const covered = Math.min(part.amountMinor, unused.get(part.orderId) ?? 0)
      unused.set(part.orderId, (unused.get(part.orderId) ?? 0) - covered)
      if (part.amountMinor > covered)
        outstanding.push({ duePartId: part.id, outstandingMinor: part.amountMinor - covered })
    }
    return outstanding
  }

  /**
   * Per order, what its bookings' own settlements cover of their own fees (design §18.5): only that is taken off the
   * order's fee parts, so a paid court never covers a sibling's fee.
   */
  private async feesCovered(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
    const feeLines = await tx.orderLine.groupBy({
      by: ['orderId', 'bookingId'],
      where: { orderId: { in: [...orderIds] }, kind: { in: [...FEE_LINE_KINDS] } },
      _sum: { amountMinor: true },
      orderBy: [{ orderId: 'asc' }, { bookingId: 'asc' }],
    })
    const settled = await this.settledByBooking(
      tx,
      feeLines.flatMap((line) => (line.bookingId === null ? [] : [line.bookingId])),
    )
    const covered = new Map<string, number>()
    for (const line of feeLines) {
      const own = Math.min(line._sum.amountMinor ?? 0, line.bookingId === null ? 0 : (settled.get(line.bookingId) ?? 0))
      covered.set(line.orderId, (covered.get(line.orderId) ?? 0) + own)
    }
    return covered
  }

  creditBalance(): Promise<number> {
    return Promise.resolve(0)
  }

  refund(_tx: TenantTx, req: { amountMinor: number }): Promise<'done' | 'unsupported'> {
    return Promise.resolve(req.amountMinor > 0 ? 'unsupported' : 'done')
  }

  canRefund(_tx: TenantTx, req: { amountMinor: number }): Promise<boolean> {
    return Promise.resolve(req.amountMinor === 0)
  }

  bookingConfirmed(): Promise<void> {
    return Promise.resolve()
  }

  bookingCancelled(): Promise<void> {
    return Promise.resolve()
  }

  bookingMoved(): Promise<void> {
    return Promise.resolve()
  }

  bookingNoShow(): Promise<void> {
    return Promise.resolve()
  }

  benefitCardsConfirmed(): Promise<void> {
    return Promise.resolve()
  }

  benefitCardsUndone(): Promise<void> {
    return Promise.resolve()
  }
}
