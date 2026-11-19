import { ActorKind, DuePartPurpose, LedgerTransactionKind, NotificationKind, Prisma } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { adjustmentEntries, benefitEntries, postLedger } from '../../src/sales/ledger/posting'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/**
 * Takes the seed's orders out of the ledger before they are written again, so a rerun never posts twice and never trips
 * a foreign key on a due part or a booking. As the schema owner: the runtime role cannot delete any of it. A transaction
 * that touches one of these orders goes whole, so every sum stays zero, and with it the payment, refund and documents
 * recorded on it (a QE leftover on a seeded booking). An order with no booking goes the same way: its money is found by
 * its account, its payment by the part. A cleared document takes its rendered file's row and its mail along, so a rerun
 * after `payments-work` keeps every count.
 */
export async function clearSeededLedger(
  tx: Tx,
  orderIds: readonly string[],
  bookingIds: readonly string[],
): Promise<void> {
  const orders = [...orderIds]
  const bookings = [...bookingIds]
  const accounts = await tx.ledgerAccount.findMany({
    where: { kind: 'order', orderId: { in: orders } },
    select: { id: true },
  })
  const accountIds = accounts.map((account) => account.id)
  const entries = await tx.ledgerEntry.findMany({
    where: { OR: [{ accountId: { in: accountIds } }, { bookingId: { in: bookings } }] },
    select: { transactionId: true },
    distinct: ['transactionId'],
    orderBy: { transactionId: 'asc' },
  })
  const transactionIds = entries.map((entry) => entry.transactionId)
  const payments = await tx.payment.findMany({
    where: {
      OR: [
        { ledgerTransactionId: { in: transactionIds } },
        { heldOrderId: { in: orders } },
        { parts: { some: { orderId: { in: orders } } } },
      ],
    },
    select: { id: true },
  })
  const paymentIds = payments.map((payment) => payment.id)
  const refunds = await tx.refund.findMany({
    where: {
      OR: [
        { orderId: { in: orders } },
        { paymentId: { in: paymentIds } },
        { ledgerTransactionId: { in: transactionIds } },
        { reversalTransactionId: { in: transactionIds } },
      ],
    },
    select: { id: true, ledgerTransactionId: true, reversalTransactionId: true },
  })
  const documents = {
    OR: [
      { orderId: { in: orders } },
      { paymentId: { in: paymentIds } },
      { refundId: { in: refunds.map((refund) => refund.id) } },
    ],
  } satisfies Prisma.BillingDocumentWhereInput
  const cleared = await tx.billingDocument.findMany({ where: documents, select: { id: true, documentId: true } })
  await tx.billingDocument.deleteMany({ where: { ...documents, originalDocumentId: { not: null } } })
  await tx.billingDocument.deleteMany({ where: documents })
  await tx.document.deleteMany({
    where: { id: { in: cleared.flatMap(({ documentId }) => (documentId === null ? [] : [documentId])) } },
  })
  await tx.notificationOutbox.deleteMany({
    where: {
      dedupeKey: {
        in: cleared.flatMap(({ id }) => [
          `${NotificationKind.payment_receipt}:${id}`,
          `${NotificationKind.refund_issued}:${id}`,
        ]),
      },
    },
  })
  await tx.refund.deleteMany({ where: { id: { in: refunds.map((refund) => refund.id) } } })
  await tx.paymentGatewayEvent.deleteMany({ where: { paymentId: { in: paymentIds } } })
  await tx.paymentPart.deleteMany({ where: { paymentId: { in: paymentIds } } })
  await tx.payment.deleteMany({ where: { id: { in: paymentIds } } })
  const allTransactionIds = [
    ...transactionIds,
    ...refunds.flatMap((refund) => [
      refund.ledgerTransactionId,
      refund.reversalTransactionId ?? refund.ledgerTransactionId,
    ]),
  ]
  await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: allTransactionIds } } })
  await tx.ledgerTransaction.deleteMany({ where: { id: { in: allTransactionIds } } })
  await tx.ledgerAccount.deleteMany({ where: { id: { in: accountIds } } })
}

/** A confirmed card use settles its booking (M16): the posting `benefitCardsConfirmed` writes at check-in. */
export async function postSeededBenefitUse(
  tx: Tx,
  use: { bookingId: string; providerId: string; coveredMinor: number; at: Date; staffId: string | null },
): Promise<void> {
  const { orderId } = await tx.booking.findUniqueOrThrow({
    where: { id: use.bookingId },
    select: { orderId: true },
  })
  const { id } = await tx.orderDuePart.findFirstOrThrow({
    where: { orderId, purpose: DuePartPurpose.charge },
    select: { id: true },
    orderBy: { seq: 'asc' },
  })
  await postLedger(tx, {
    kind: LedgerTransactionKind.benefit_settlement,
    actor: { kind: use.staffId === null ? ActorKind.system : ActorKind.staff, staffId: use.staffId },
    occurredAt: use.at,
    entries: benefitEntries(
      orderId,
      { orderDuePartId: id, bookingId: use.bookingId },
      use.providerId,
      use.coveredMinor,
    ),
  })
}

/**
 * A leftover booking the seed cancels without the app's cancellation (`seed` reason): whatever it still owes is written
 * down, or a QE leftover would become a debt of a test customer.
 */
export async function writeDownCancelledLeftover(tx: Tx, bookingId: string, at: Date): Promise<void> {
  const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderId: true } })
  const groups = await tx.ledgerEntry.groupBy({
    by: ['orderDuePartId'],
    where: { bookingId, account: { kind: 'order' }, orderDuePartId: { not: null } },
    _sum: { amountMinor: true },
    orderBy: { orderDuePartId: 'asc' },
  })
  await postLedger(tx, {
    kind: LedgerTransactionKind.order_adjustment,
    actor: { kind: ActorKind.system, staffId: null },
    occurredAt: at,
    entries: groups.flatMap(({ orderDuePartId, _sum }) => {
      const owed = Number(_sum.amountMinor ?? 0n)
      return orderDuePartId === null || owed <= 0
        ? []
        : adjustmentEntries(orderId, { orderDuePartId, bookingId }, -owed)
    }),
  })
}
