import { clearSeededLedger, postSeededLedger } from '../../prisma/seed/ledger.seed'
import { adjustmentEntries, postLedger } from '../../src/sales/ledger/posting'
import { OwnerTx } from './centre.utils'

/**
 * Posts what fixture rows already say happened, as the seed does (`postSeededLedger`): the charge of a confirmed booking,
 * a real payment when it reached `confirmed_paid`, the write-down of a cancelled or no-show one. Call it once, after the
 * booking's lines, due parts and events are written. Money is a fact of the ledger, never of a status.
 */
export async function postFixtureLedger(tx: OwnerTx, bookingIds: readonly string[]): Promise<void> {
  const bookings = await tx.booking.findMany({
    // Imported history carries no money (payments design §7.8).
    where: { id: { in: [...bookingIds] }, origin: { not: 'imported_history' } },
    select: {
      id: true,
      centreId: true,
      orderId: true,
      status: true,
      createdByStaffId: true,
      order: { select: { customerProfileId: true, currency: true } },
      orderLines: true,
      events: { orderBy: { id: 'asc' } },
    },
  })
  for (const { centreId, order, orderLines, events, ...booking } of bookings)
    await postSeededLedger(tx, centreId, [{ booking, order, lines: orderLines, events }])
}

/** A fee planted as debt: Dr order / Cr revenue on its due part, as a cancellation posts it. */
export async function postFixtureDebt(
  tx: OwnerTx,
  part: { id: string; orderId: string; amountMinor: number },
  bookingId: string | null = null,
): Promise<void> {
  await postLedger(tx, {
    kind: 'order_adjustment',
    actor: { kind: 'system', staffId: null },
    occurredAt: new Date(),
    entries: adjustmentEntries(part.orderId, { orderDuePartId: part.id, bookingId }, part.amountMinor),
  })
}

/** Every order of the centre out of the ledger: a test that resets its bookings resets their money with them. */
export async function clearCentreLedger(tx: OwnerTx, centreId: string): Promise<void> {
  const orders = await tx.order.findMany({ where: { centreId }, select: { id: true } })
  await clearSeededLedger(
    tx,
    orders.map((order) => order.id),
    [],
  )
}
