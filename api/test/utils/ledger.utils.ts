import { Prisma } from '../../generated/prisma'
import { clearSeededLedger } from '../../prisma/seed/ledger.seed'
import { postSeededLedger } from '../../src/platform/trials/sample/sample-ledger'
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

/**
 * For a test that plants a posting's race: `before` runs ahead of each call of one write on `ledgerAccount`, between what
 * the posting read and what it writes.
 */
export function beforeAccountWrite(
  tx: OwnerTx,
  write: 'createMany' | 'updateMany',
  before: () => Promise<unknown>,
): OwnerTx {
  const accounts = new Proxy(tx.ledgerAccount, {
    get(target, property, receiver) {
      if (property !== write) return Reflect.get(target, property, receiver) as unknown
      return async (args: never) => {
        await before()
        return (target[write] as (args: never) => Promise<unknown>)(args)
      }
    },
  })
  return new Proxy(tx, {
    get: (target, property, receiver) =>
      property === 'ledgerAccount' ? accounts : (Reflect.get(target, property, receiver) as unknown),
  })
}

/**
 * Every order of the centre out of the ledger, and whatever sits on a pass or a voucher with no order (a desk draw): a
 * test that resets its bookings resets their money with them.
 */
export async function clearCentreLedger(tx: OwnerTx, centreId: string): Promise<void> {
  const holdingAccounts = { centreId, kind: { in: ['pass', 'gift_voucher'] } } satisfies Prisma.LedgerAccountWhereInput
  const onHoldings = await tx.ledgerEntry.findMany({
    where: { account: holdingAccounts },
    select: { transactionId: true },
    distinct: ['transactionId'],
    orderBy: { transactionId: 'asc' },
  })
  const transactionIds = onHoldings.map((entry) => entry.transactionId)
  const orders = await tx.order.findMany({ where: { centreId }, select: { id: true } })
  await clearSeededLedger(
    tx,
    orders.map((order) => order.id),
    [],
  )
  await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: transactionIds } } })
  await tx.ledgerTransaction.deleteMany({ where: { id: { in: transactionIds } } })
  await tx.ledgerAccount.deleteMany({ where: holdingAccounts })
}
