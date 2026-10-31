import { randomUUID } from 'node:crypto'

import { Prisma } from '../../generated/prisma'
import { OwnerTx } from '../utils/centre.utils'
import { JIH } from '../utils/my-bookings.utils'

interface MoneyRowsInput {
  profileId: string
  orderId: string
  bookingId: string
  staffId: string
  /** What the erasure must clear from the mutable rows: a customer's own account. */
  updatedBy: string
  note: string
}

const AMOUNT_MINOR = 5_000

/**
 * A row in every payments table for one order: a desk payment, its part and receipt, a refund to credit with a note, the
 * credit paid out again, a gateway event. Every balance nets to zero, so settled, debt and credit figures read as without
 * it; the owner plants it because the routes that write these rows belong to later tasks of the payments plan.
 */
export async function moneyRows(tx: OwnerTx, input: MoneyRowsInput): Promise<void> {
  const { profileId, orderId, bookingId, staffId, updatedBy, note } = input
  const base = { centreId: JIH, currency: 'CZK' as const }
  const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } })
  // The order's charge may have opened its account already, and an earlier call the centre's cash.
  const accountOf = async (owner: Prisma.LedgerAccountUncheckedCreateInput) =>
    (await tx.ledgerAccount.findFirst({
      where: { centreId: JIH, kind: owner.kind, orderId: owner.orderId ?? null },
    })) ?? tx.ledgerAccount.create({ data: owner })
  const orderAccount = await accountOf({ ...base, kind: 'order', orderId })
  const credit = await tx.ledgerAccount.create({
    data: { ...base, kind: 'customer_credit', customerProfileId: profileId },
  })
  const cash = await accountOf({ ...base, kind: 'cash' })
  const posting = async (
    kind: 'payment' | 'refund' | 'credit_payout',
    debit: { accountId: string; onOrder?: boolean },
    creditTo: { accountId: string; onOrder?: boolean },
  ): Promise<string> => {
    const { id } = await tx.ledgerTransaction.create({
      data: { ...base, kind, actorKind: 'staff', actorStaffId: staffId, occurredAt: new Date() },
    })
    const entry = (side: { accountId: string; onOrder?: boolean }, amountMinor: number) => ({
      centreId: JIH,
      transactionId: id,
      accountId: side.accountId,
      amountMinor,
      ...(side.onOrder ? { orderDuePartId: part.id, bookingId } : {}),
    })
    await tx.ledgerEntry.createMany({ data: [entry(debit, AMOUNT_MINOR), entry(creditTo, -AMOUNT_MINOR)] })
    return id
  }
  const paymentTx = await posting('payment', { accountId: cash.id }, { accountId: orderAccount.id, onOrder: true })
  const refundTx = await posting('refund', { accountId: orderAccount.id, onOrder: true }, { accountId: credit.id })
  await posting('credit_payout', { accountId: credit.id }, { accountId: cash.id })
  const payment = await tx.payment.create({
    data: {
      ...base,
      customerProfileId: profileId,
      ledgerTransactionId: paymentTx,
      recordedByStaffId: staffId,
      tender: 'cash',
      status: 'paid',
      amountMinor: AMOUNT_MINOR,
      paidAt: new Date(),
      updatedBy,
    },
  })
  await tx.paymentPart.create({
    data: {
      centreId: JIH,
      paymentId: payment.id,
      orderId,
      orderDuePartId: part.id,
      bookingId,
      amountMinor: AMOUNT_MINOR,
    },
  })
  await tx.refund.create({
    data: {
      centreId: JIH,
      orderId,
      paymentId: payment.id,
      bookingId,
      ledgerTransactionId: refundTx,
      staffId,
      actorKind: 'staff',
      target: 'credit',
      status: 'accepted',
      reason: 'other',
      note,
      amountMinor: AMOUNT_MINOR,
      acceptedAt: new Date(),
      updatedBy,
    },
  })
  await tx.billingDocument.create({
    data: {
      ...base,
      paymentId: payment.id,
      orderId,
      subjectProfileId: profileId,
      number: `D-${randomUUID()}`,
      kind: 'receipt',
      totalMinor: AMOUNT_MINOR,
      vatBreakdown: [],
      language: 'cs',
      issuedAt: new Date(),
    },
  })
  await tx.paymentGatewayEvent.create({
    data: {
      centreId: JIH,
      provider: 'comgate',
      providerEventKey: `${randomUUID()}:PAID`,
      sourceIp: '127.0.0.1',
    },
  })
}
