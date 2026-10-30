import { Injectable } from '@nestjs/common'

import { BookingStatus, DuePartPurpose, OrderLineKind } from '../../../generated/prisma'
import { Settlement, TenantTx } from './settlement.port'

/** The lines a booking's own price is made of (court time, surcharges, add-ons): what a seeded payment settled. */
const PRICE_LINE_KINDS: readonly OrderLineKind[] = [
  OrderLineKind.court_time,
  OrderLineKind.surcharge,
  OrderLineKind.add_on,
]

/**
 * The `SETTLEMENT` binding until the ledger core lands (customer-booking design §7.1, ADR draft B). Before Payments
 * (P2) no money moves through the app, so it never claims money it does not hold:
 * - an order is settled by Σ its booking's court-time, surcharge and add-on lines only when the booking ever reached
 *   `confirmed_paid` (a `BookingEvent.toStatus`; only the seed gets there), else 0;
 * - debt counts **fee** due parts past due only, per order less what it settled (a played pay-later booking cannot be
 *   paid at the desk yet, so its charge part would block every pay-later customer);
 * - credit is 0, a refund of any amount is `unsupported` (and `canRefund` says so), the hooks post nothing.
 * It reads the booking tables through Prisma only, never `src/booking` (depcruise `sales-not-to-booking`).
 */
@Injectable()
export class InterimSettlement implements Settlement {
  async settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
    const settled = new Map<string, number>(orderIds.map((id) => [id, 0]))
    if (orderIds.length === 0) return settled
    const paid = await tx.booking.findMany({
      where: { orderId: { in: [...orderIds] }, events: { some: { toStatus: BookingStatus.confirmed_paid } } },
      select: { id: true },
    })
    if (paid.length === 0) return settled
    const sums = await tx.orderLine.groupBy({
      by: ['orderId'],
      where: { bookingId: { in: paid.map((b) => b.id) }, kind: { in: [...PRICE_LINE_KINDS] } },
      _sum: { amountMinor: true },
      orderBy: { orderId: 'asc' },
    })
    for (const sum of sums) settled.set(sum.orderId, sum._sum.amountMinor ?? 0)
    return settled
  }

  /** Σ a booking's own price lines when it ever reached `confirmed_paid`, else 0 (§18.5: per booking, not per order). */
  async settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
    const settled = new Map<string, number>(bookingIds.map((id) => [id, 0]))
    if (bookingIds.length === 0) return settled
    const sums = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: {
        bookingId: { in: [...bookingIds] },
        kind: { in: [...PRICE_LINE_KINDS] },
        booking: { events: { some: { toStatus: BookingStatus.confirmed_paid } } },
      },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    for (const sum of sums) if (sum.bookingId !== null) settled.set(sum.bookingId, sum._sum.amountMinor ?? 0)
    return settled
  }

  async owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    const fees = await tx.orderDuePart.groupBy({
      by: ['orderId'],
      where: { purpose: DuePartPurpose.fee, dueAt: { lte: now }, order: { customerProfileId: profileId } },
      _sum: { amountMinor: true },
      orderBy: { orderId: 'asc' },
    })
    if (fees.length === 0) return 0
    const settled = await this.settled(
      tx,
      fees.map((f) => f.orderId),
    )
    return fees.reduce((owed, f) => owed + Math.max(0, (f._sum.amountMinor ?? 0) - (settled.get(f.orderId) ?? 0)), 0)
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
}
