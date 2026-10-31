import {
  ActorKind,
  BookingStatus,
  Currency,
  DuePartPurpose,
  LedgerTransactionKind,
  NotificationKind,
  OrderLineKind,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  Tender,
} from '../../generated/prisma'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import {
  adjustmentEntries,
  benefitEntries,
  chargeEntries,
  LedgerActor,
  paymentEntries,
  postLedger,
  writeDownEntries,
  writeDownOf,
} from '../../src/sales/ledger/posting'
import { PRICE_LINE_KINDS, TOTAL_LINE_KINDS } from '../../src/sales/orders/order-lines'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

type SeededEvent = Pick<Prisma.BookingEventCreateManyInput, 'toStatus' | 'createdAt'>

/** What the ledger needs of one written booking; `BookingRows` and the customers seed's rows both are one. */
export interface SeededLedgerRows {
  booking: { id: string; orderId: string; status: BookingStatus; createdByStaffId?: unknown }
  order: { customerProfileId: string; currency: Currency }
  lines: readonly Pick<Prisma.OrderLineCreateManyInput, 'bookingId' | 'kind' | 'amountMinor' | 'revision'>[]
  events: readonly SeededEvent[]
  /** Who took the money of a `confirmed_paid` booking; without it, a desk's cash or the reception's terminal (`seededPayment`). */
  payment?: SeededPaymentFacts
}

/** The money of one seeded paid booking, as it was really taken (payments design §9). */
export interface SeededPaymentFacts {
  tender: Tender
  staffId: string | null
  at: Date
  /** A gateway payment: its pinned account and the gateway's own id; test mode, as jih's account is. */
  gateway?: { accountId: string; transactionId: string }
}

const CONFIRMED: readonly BookingStatus[] = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]
const NEVER_CONFIRMED: readonly BookingStatus[] = [BookingStatus.held, BookingStatus.expired]
const ENDED_WITH_WRITE_DOWN: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.no_show]
const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]

const sumOf = (lines: readonly { amountMinor: number }[]): number =>
  lines.reduce((sum, line) => sum + line.amountMinor, 0)

/** The create inputs' optional columns may be `Prisma.skip`; the seeds write plain values. */
const dateOf = (at: unknown, fallback: Date): Date => (at instanceof Date ? at : fallback)
const staffOf = (rows: SeededLedgerRows): string | null =>
  typeof rows.booking.createdByStaffId === 'string' ? rows.booking.createdByStaffId : null
const isConfirmation = ({ toStatus }: SeededEvent): boolean => CONFIRMED.some((status) => status === toStatus)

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

/**
 * Posts what the seeded stories say happened, over the same posting builders the running app uses (payments design §9,
 * plan P15, M16), after the orders, lines and due parts are written. Every confirmed booking gets its `order_charge`; a
 * `confirmed_paid` one a real `Payment` with its part and posting, no receipt yet; a cancelled or no-show one its
 * write-down, as `bookingEnded` posts it. So every figure the calendar read before the ledger stays what it was, with one
 * intended exception: a played, unpaid pay-later booking is now debt (payments design §2.2, §13 item 10).
 */
export async function postSeededLedger(tx: Tx, centreId: string, all: readonly SeededLedgerRows[]): Promise<void> {
  const parts = await tx.orderDuePart.findMany({
    where: { orderId: { in: all.map((rows) => rows.booking.orderId) } },
    select: { id: true, orderId: true, purpose: true },
    orderBy: { seq: 'asc' },
  })
  for (const rows of all) {
    const { booking } = rows
    const confirmedAt = rows.events.find(isConfirmation)
    const chargePart = parts.find((p) => p.orderId === booking.orderId && p.purpose === DuePartPurpose.charge)
    if (NEVER_CONFIRMED.includes(booking.status) || chargePart === undefined) continue
    const feePart = parts.find((p) => p.orderId === booking.orderId && p.purpose === DuePartPurpose.fee)
    const at = dateOf(confirmedAt?.createdAt, new Date())
    const own = rows.lines.filter((line) => line.bookingId === booking.id)
    const staffId = staffOf(rows)
    const actor: LedgerActor = { kind: staffId === null ? ActorKind.customer : ActorKind.staff, staffId }
    const totalMinor = sumOf(own.filter((line) => TOTAL_LINE_KINDS.includes(line.kind)))
    await postLedger(tx, {
      kind: LedgerTransactionKind.order_charge,
      actor,
      occurredAt: at,
      entries: chargeEntries(booking.orderId, chargePart.id, [{ bookingId: booking.id, totalMinor }]),
    })
    const paid =
      booking.status === BookingStatus.confirmed_paid ||
      rows.events.some((event) => event.toStatus === BookingStatus.confirmed_paid)
    const paidMinor = paid
      ? sumOf(own.filter((line) => PRICE_LINE_KINDS.includes(line.kind) && (line.revision ?? 0) === 0))
      : 0
    if (paidMinor > 0) await seededPayment(tx, centreId, rows, chargePart.id, { at, amountMinor: paidMinor })
    if (!ENDED_WITH_WRITE_DOWN.includes(booking.status)) continue
    const endedAt = rows.events.find((event) => event.toStatus === booking.status)
    await postLedger(tx, {
      kind: LedgerTransactionKind.order_adjustment,
      actor,
      occurredAt: dateOf(endedAt?.createdAt, at),
      entries: writeDownEntries(
        booking.orderId,
        booking.id,
        { chargeDuePartId: chargePart.id, feeDuePartId: feePart?.id ?? null },
        writeDownOf({
          totalMinor,
          settledMinor: paidMinor,
          refundMinor: 0,
          feeMinor: sumOf(own.filter((line) => FEE_LINE_KINDS.includes(line.kind))),
        }),
      ),
    })
  }
}

/** What `rows.payment` says; else a desk's tender for a desk booking, the reception's terminal for an online one. */
async function seededPayment(
  tx: Tx,
  centreId: string,
  rows: SeededLedgerRows,
  chargeDuePartId: string,
  money: { at: Date; amountMinor: number },
): Promise<void> {
  const { booking, order } = rows
  const { amountMinor } = money
  const staffId = rows.payment === undefined ? staffOf(rows) : rows.payment.staffId
  const tender = rows.payment?.tender ?? (staffId === null ? Tender.card_terminal : Tender.cash)
  const at = rows.payment?.at ?? money.at
  const gateway = rows.payment?.gateway
  const posted = await postLedger(tx, {
    kind: LedgerTransactionKind.payment,
    actor: { kind: staffId === null ? ActorKind.customer : ActorKind.staff, staffId },
    occurredAt: at,
    entries: paymentEntries({ tender, amountMinor, roundingMinor: 0 }, [
      { orderId: booking.orderId, orderDuePartId: chargeDuePartId, bookingId: booking.id, amountMinor },
    ]),
  })
  const { id: paymentId } = await tx.payment.create({
    data: {
      centreId,
      customerProfileId: order.customerProfileId,
      ledgerTransactionId: posted?.transactionId ?? null,
      recordedByStaffId: staffId,
      tender,
      status: PaymentStatus.paid,
      amountMinor,
      currency: order.currency,
      paidAt: at,
      ...(gateway === undefined
        ? {}
        : {
            gatewayAccountId: gateway.accountId,
            provider: PaymentProvider.comgate,
            providerTransactionId: gateway.transactionId,
            heldOrderId: booking.orderId,
            testMode: true,
          }),
    },
    select: { id: true },
  })
  await tx.paymentPart.create({
    data: {
      centreId,
      paymentId,
      orderId: booking.orderId,
      orderDuePartId: chargeDuePartId,
      bookingId: booking.id,
      amountMinor,
    },
  })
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
