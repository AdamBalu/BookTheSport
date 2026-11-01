import { Inject, Injectable } from '@nestjs/common'

import {
  ActorKind,
  GatewayEventOutcome,
  OrderLineKind,
  Payment,
  PaymentStatus,
  Prisma,
  RefundReason,
} from '../../generated/prisma'
import { BookingPaymentService } from '../booking/bookings/booking-payment.service'
import { BookingSettlementService } from '../booking/settlement/booking-settlement.service'
import { CustomLogger } from '../logging/logger.service'
import { ProductSalesService } from '../products/sales/product-sales.service'
import { BillingService } from '../sales/billing/billing.service'
import { CreditService } from '../sales/credit/credit.service'
import { CreditSpendService } from '../sales/credit/credit-spend.service'
import { CreditTopUpsService } from '../sales/credit/credit-top-ups.service'
import { LedgerService } from '../sales/ledger/ledger.service'
import { OrdersService } from '../sales/orders/orders.service'
import { PaymentPostingService } from '../sales/payments/payment-posting.service'
import { RefundsService, ShareCap } from '../sales/refunds/refunds.service'
import { TenantTx } from '../sales/settlement/settlement.port'
import { TenantDb } from '../tenancy/tenant-db.service'
import { gatewayOf, GatewayPaymentState, PAYMENT_GATEWAYS, PaymentGateways } from './gateway/payment-gateway.port'
import { GatewayCredentialsService } from './gateway-account/gateway-credentials.service'

const PAYMENT_SELECT = {
  id: true,
  customerProfileId: true,
  tender: true,
  provider: true,
  gatewayAccountId: true,
  providerTransactionId: true,
  status: true,
  amountMinor: true,
  roundingMinor: true,
  currency: true,
  testMode: true,
  heldOrderId: true,
  checkoutSnapshot: true,
  creditReservedMinor: true,
  updatedBy: true,
  parts: {
    select: { orderId: true, orderDuePartId: true, bookingId: true, amountMinor: true },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PaymentSelect

type ConfirmablePayment = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>

/** What a payment with no hold delivered, once its money is here. */
type Delivery = { delivered: false } | { delivered: true; creditPayment: Payment | null }

/** Prisma's codes for a lock, a pool or a connection: nothing about the sale, so the next ask may well succeed. */
const PASSING_CODES: readonly string[] = ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028', 'P2034']
const PASSING_TEXT = /deadlock detected|could not serialize|lock timeout|connection|canceling statement/i

/** Whether a failed delivery can pass by itself. Everything else would fail the same way at every ask. */
const mayPass = (err: unknown): boolean => {
  const { code, message } = err as { code?: unknown; message?: unknown }
  return (
    (typeof code === 'string' && PASSING_CODES.includes(code)) ||
    (typeof message === 'string' && PASSING_TEXT.test(message))
  )
}

/** Who applied the gateway's answer: nobody in person. */
const SYSTEM = { kind: ActorKind.system, staffId: null }

/** Statuses `PAID` may still land on: the gateway's answer wins over a local `cancelled` or `failed` (§5.3). */
const PAYABLE: PaymentStatus[] = [
  PaymentStatus.created,
  PaymentStatus.pending,
  PaymentStatus.cancelled,
  PaymentStatus.failed,
]

/** What test money landing on a live centre can still fail: a payment already `paid` landed before it went live. */
const REFUSABLE: PaymentStatus[] = [PaymentStatus.created, PaymentStatus.pending, PaymentStatus.cancelled]

/** Who asked the gateway; the log names it, nothing else depends on it. */
export type SyncSource = 'notification' | 'reconcile' | 'return'

/**
 * Turns the gateway's status answer into money (payments design §5.3). Three callers, one path: the notification, the
 * reconcile task and the return page's refresh. A notification decides nothing: only this status answer does, and it is
 * read outside any transaction.
 */
@Injectable()
export class PaymentConfirmer {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly credentials: GatewayCredentialsService,
    private readonly bookingPayments: BookingPaymentService,
    private readonly orders: OrdersService,
    private readonly posting: PaymentPostingService,
    private readonly refunds: RefundsService,
    private readonly billing: BillingService,
    private readonly ledger: LedgerService,
    private readonly settlement: BookingSettlementService,
    private readonly topUps: CreditTopUpsService,
    private readonly credit: CreditService,
    private readonly creditSpend: CreditSpendService,
    private readonly products: ProductSalesService,
    private readonly logger: CustomLogger,
    @Inject(PAYMENT_GATEWAYS) private readonly gateways: PaymentGateways,
  ) {}

  /**
   * Rejects when the gateway could not be asked; the caller decides what that means. `onDecided` runs in the applying
   * transaction once the gateway has a final answer; a `pending` one decides nothing, so it never runs for that.
   */
  async sync(
    centreId: string,
    paymentId: string,
    source: SyncSource,
    onDecided?: (tx: TenantTx, outcome: GatewayEventOutcome) => Promise<void>,
  ): Promise<GatewayEventOutcome> {
    const found = await this.tenantDb.run(centreId, async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId }, select: PAYMENT_SELECT })
      if (!payment?.provider || !payment.gatewayAccountId || !payment.providerTransactionId) return null
      const credentials = await this.credentials.forAccount(tx, payment.gatewayAccountId)
      return {
        payment,
        provider: payment.provider,
        transactionId: payment.providerTransactionId,
        // `forAccount`'s mode is the row's current one; a payment keeps the mode it was born in.
        credentials: { ...credentials, testMode: payment.testMode },
      }
    })
    if (found === null) return GatewayEventOutcome.ignored_unknown
    const gateway = gatewayOf(this.gateways, found.provider)
    const state = await gateway.status(found.credentials, found.transactionId)
    return this.tenantDb.run(centreId, async (tx) => {
      const outcome = await this.applyState(tx, found.payment, state, source)
      if (state.status !== 'pending') await onDecided?.(tx, outcome)
      return outcome
    })
  }

  /**
   * One transaction. The status was asked for by the stored transaction id, so the reference is matched by that; amount,
   * currency and above all `test` must equal the payment's. That keeps a gateway's wrong answer out; `applyPaid` keeps out
   * the right answer about a test payment on a centre gone live. Neither lets a test payment confirm a live booking.
   */
  async applyState(
    tx: TenantTx,
    payment: ConfirmablePayment,
    state: GatewayPaymentState,
    source: SyncSource,
  ): Promise<GatewayEventOutcome> {
    if (
      state.amountMinor !== payment.amountMinor ||
      state.currency !== payment.currency ||
      state.testMode !== payment.testMode
    ) {
      this.logger.errorWithCapture({
        message: 'The gateway answered other figures than the payment has. Nothing was applied.',
        code: 'PAYMENT_MISMATCH',
        paymentId: payment.id,
        source,
      })
      return GatewayEventOutcome.mismatch
    }
    if (state.status === 'pending') return GatewayEventOutcome.processed
    await this.orders.lockOrders(tx, this.orderIdsOf(payment))
    return state.status === 'paid' ? this.applyPaid(tx, payment) : this.applyCancelled(tx, payment, source)
  }

  /** The customer's cancel, when the gateway said it is cancelled or was never reached. */
  cancelled(centreId: string, paymentId: string): Promise<GatewayEventOutcome> {
    return this.tenantDb.run(centreId, async (tx) => {
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: PAYMENT_SELECT })
      await this.orders.lockOrders(tx, this.orderIdsOf(payment))
      return this.applyCancelled(tx, payment, 'return')
    })
  }

  private orderIdsOf(payment: ConfirmablePayment): string[] {
    return [
      ...(payment.heldOrderId === null ? [] : [payment.heldOrderId]),
      ...payment.parts.map((part) => part.orderId),
    ]
  }

  /** Exactly once: the guarded update lets one caller through; the unique keys behind it are the second guard. */
  private async applyPaid(tx: TenantTx, payment: ConfirmablePayment): Promise<GatewayEventOutcome> {
    const now = new Date()
    const deadTopUp = payment.heldOrderId === null && (await this.topUpHolderGone(tx, payment))
    if (await this.isTestMoneyOnLive(tx, payment, deadTopUp)) return this.refuseTestMoney(tx, payment, now)
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: PAYABLE } },
      data: { status: PaymentStatus.paid, paidAt: now },
    })
    if (count === 0) return GatewayEventOutcome.duplicate
    // Named point (credit design §8.1, passes design §9): for a payment with no `heldOrderId`, what must exist before
    // the money is allocated goes here: a top-up's charge, a product's fulfilment.
    const delivery = payment.heldOrderId === null ? await this.deliver(tx, payment, now, deadTopUp) : null
    const undelivered = delivery?.delivered === false
    const held =
      payment.heldOrderId === null
        ? null
        : await this.bookingPayments.confirmPaid(tx, { ...payment, heldOrderId: payment.heldOrderId }, now)
    // Read before the posting, after the named point: what was settled meanwhile, at the desk, is surplus here.
    const surplus = delivery?.delivered ? await this.surplusOf(tx, payment) : []
    await this.posting.settle(tx, payment, payment.parts, SYSTEM, now)
    // Past the check above, only a top-up can still be test money on a live centre.
    if (payment.heldOrderId === null && payment.testMode && payment.gatewayAccountId !== null) {
      if ((await this.ledger.gatewayWentLive(tx)) !== null) await this.topUps.voidTestTopUp(tx, payment.id, SYSTEM, now)
    }
    const confirmed = held?.outcome === 'confirmed' ? held : null
    if (surplus.length > 0)
      await this.refunds.requestSystemForPayment(
        tx,
        {
          paymentId: payment.id,
          amountMinor: surplus.reduce((sum, share) => sum + share.amountMinor, 0),
          reason: RefundReason.surplus,
          shares: surplus,
        },
        now,
      )
    if (held?.outcome === 'too_late' || undelivered)
      await this.refunds.requestSystemForPayment(
        tx,
        { paymentId: payment.id, amountMinor: payment.amountMinor, reason: RefundReason.payment_too_late },
        now,
      )
    else
      await this.settlement.syncPaid(
        tx,
        [
          ...payment.parts.flatMap((part) => (part.bookingId === null ? [] : [part.bookingId])),
          // A court the credit paid whole has no part of this payment.
          ...(confirmed?.bookingIds ?? []),
        ],
        { kind: ActorKind.system, accountId: null },
        now,
      )
    const creditPayment = delivery?.delivered ? delivery.creditPayment : null
    for (const other of [...(confirmed?.payments ?? []), ...(creditPayment === null ? [] : [creditPayment])])
      await this.billing.issueReceipt(tx, other)
    await this.billing.issueReceipt(tx, payment)
    return GatewayEventOutcome.processed
  }

  /**
   * A payment keeps the mode it started in (§3), so test money can land after the centre went live, and it pays for nothing
   * real. A top-up alone goes on: it moves no real thing and voids itself as it lands (credit design §2.9). It keeps its
   * lock order, taking the account's lock after the posting. A top-up with nobody left to credit has nothing to void.
   */
  private async isTestMoneyOnLive(tx: TenantTx, payment: ConfirmablePayment, deadTopUp: boolean): Promise<boolean> {
    if (!payment.testMode || payment.gatewayAccountId === null) return false
    if (payment.heldOrderId === null && !deadTopUp && (await this.isTopUp(tx, payment))) return false
    return (await this.ledger.gatewayWentLive(tx)) !== null
  }

  private async isTopUp(tx: TenantTx, payment: ConfirmablePayment): Promise<boolean> {
    const lines = await tx.orderLine.count({
      where: { orderId: { in: payment.parts.map((part) => part.orderId) }, kind: OrderLineKind.credit_top_up },
    })
    return lines > 0
  }

  /**
   * Nothing real happened, so nothing is recorded: no posting, no document, no refund of money that never existed. The
   * payment reads as failed, which also frees what it reserved, and a hold it was keeping is lost. A later payment, a debt
   * or a product simply stays owed. Repeating it, or a payment already `paid` before the switch, changes nothing.
   */
  private async refuseTestMoney(tx: TenantTx, payment: ConfirmablePayment, now: Date): Promise<GatewayEventOutcome> {
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: REFUSABLE } },
      data: { status: PaymentStatus.failed },
    })
    if (count === 0) return GatewayEventOutcome.duplicate
    this.logger.warn({
      message: 'A test payment landed after the centre went live. Nothing was applied.',
      code: 'PAYMENT_TEST_AFTER_LIVE',
      paymentId: payment.id,
    })
    if (payment.heldOrderId !== null && !(await this.anotherAttemptKeeps(tx, payment)))
      await this.bookingPayments.loseHold(tx, payment.heldOrderId, now)
    return GatewayEventOutcome.processed
  }

  /** A late `PAID` on an attempt given up: the hold now is the newer attempt's, and this money can't end it. */
  private async anotherAttemptKeeps(tx: TenantTx, payment: ConfirmablePayment): Promise<boolean> {
    const others = await tx.payment.count({
      where: {
        heldOrderId: payment.heldOrderId,
        id: { not: payment.id },
        status: { in: [PaymentStatus.created, PaymentStatus.pending] },
      },
    })
    return others > 0
  }

  /**
   * A top-up whose holder was anonymised: money landing now would credit an account nobody can ever reach, so it goes back
   * as late money does. Under the row lock an erasure takes: either it committed first and is seen here, or it waits, and
   * then finds this balance as its blocker (credit design §8.3).
   */
  private async topUpHolderGone(tx: TenantTx, payment: ConfirmablePayment): Promise<boolean> {
    if (!(await this.isTopUp(tx, payment))) return false
    const profileId = await this.survivorOf(tx, payment.customerProfileId)
    await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${profileId}::uuid FOR SHARE`
    const { anonymisedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { anonymisedAt: true },
    })
    return anonymisedAt !== null
  }

  /**
   * The credit a payment with no hold reserved, before anything is written, as `confirmPaid` reads a held order's: when it
   * has fallen short (it lapsed with a local `cancelled` and was spent, or a restore or a direct write took it), nothing is
   * delivered and the whole gateway amount goes back. The payment is no longer live here, so it doesn't count against itself.
   */
  private async reservedCreditShort(tx: TenantTx, payment: ConfirmablePayment, now: Date): Promise<boolean> {
    if (payment.creditReservedMinor === 0) return false
    const profileId = await this.survivorOf(tx, payment.customerProfileId)
    await this.credit.lock(tx, profileId)
    if ((await this.credit.available(tx, profileId, now)) >= payment.creditReservedMinor) return false
    this.logger.errorWithCapture({
      message: 'The credit a paid payment reserved is no longer there. The gateway money goes back.',
      code: 'CREDIT_SHORT_AT_PAID',
      paymentId: payment.id,
    })
    return true
  }

  /**
   * What must exist before a payment with no hold is allocated: its charge or holding, then the credit it reserved.
   * `delivered: false` leaves none of that written, and the whole gateway amount goes back.
   */
  private async deliver(tx: TenantTx, payment: ConfirmablePayment, now: Date, deadTopUp: boolean): Promise<Delivery> {
    if (deadTopUp || (await this.reservedCreditShort(tx, payment, now))) return { delivered: false }
    await this.chargeTopUp(tx, payment, now)
    if (!(await this.fulfilOrders(tx, payment, now))) return { delivered: false }
    return {
      delivered: true,
      creditPayment: payment.creditReservedMinor > 0 ? await this.spendReserved(tx, payment, now) : null,
    }
  }

  /**
   * The reservation becomes the credit `Payment` on the one part it was taken from, so the gateway's money finds exactly
   * its own share still owed (credit design §2.4, §8.6). The profile's survivor spends, as a merge moved the credit.
   */
  private async spendReserved(tx: TenantTx, payment: ConfirmablePayment, now: Date): Promise<Payment> {
    const [part] = payment.parts
    if (part === undefined) throw new Error('A gateway payment with a reservation has its part.')
    return this.creditSpend.spend(tx, {
      profileId: await this.survivorOf(tx, payment.customerProfileId),
      parts: [{ ...part, amountMinor: payment.creditReservedMinor }],
      amountMinor: payment.creditReservedMinor,
      actor: SYSTEM,
      updatedBy: payment.updatedBy,
      clientRequestId: null,
      testMode: payment.testMode,
      paidAt: now,
    })
  }

  private async survivorOf(tx: TenantTx, profileId: string): Promise<string> {
    const { mergedIntoId } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { mergedIntoId: true },
    })
    return mergedIntoId ?? profileId
  }

  /**
   * A top-up owes nothing until its money is here, so its charge posts now (credit design §2.3). Before the surplus read:
   * otherwise the money finds nothing owed and goes back (Review Focus 2). It has no late money: nothing was held, so a
   * `PAID` after a local `cancelled` simply credits the customer, while there is one (`topUpHolderGone`).
   */
  private async chargeTopUp(tx: TenantTx, payment: ConfirmablePayment, now: Date): Promise<void> {
    const [part] = payment.parts
    if (part === undefined) return
    const line = await tx.orderLine.findFirst({
      where: { orderId: part.orderId, kind: OrderLineKind.credit_top_up },
      select: { id: true },
    })
    if (line === null) return
    await this.topUps.charge(
      tx,
      {
        orderId: part.orderId,
        duePartId: part.orderDuePartId,
        profileId: payment.customerProfileId,
        amountMinor: part.amountMinor,
      },
      SYSTEM,
      now,
    )
  }

  /**
   * What the payment's orders sold, delivered before the money is allocated (passes design §8.3, PV4), so the charge exists
   * for it to settle, on the terms frozen at the start. A product paid after a local `cancelled` is still delivered. A line
   * already delivered reads `already`: the unique line and the order's lock turn a second caller into a no-op, not an error.
   *
   * False when it can't be delivered: money held with nothing delivered must never be a resting state. A failure rolled
   * back with the money would come back at every ask, so what `undeliverable` didn't foresee is caught at a savepoint too;
   * only what may pass by itself (`mayPass`) rolls back and is asked again.
   */
  private async fulfilOrders(tx: TenantTx, payment: ConfirmablePayment, now: Date): Promise<boolean> {
    const lines = await tx.orderLine.findMany({
      where: { orderId: { in: payment.parts.map((part) => part.orderId) }, kind: OrderLineKind.product },
      select: { uid: true, orderId: true },
      orderBy: { id: 'asc' },
    })
    if (lines.length === 0) return true
    const terms = this.products.termsIn(payment.checkoutSnapshot)
    for (const { uid, orderId } of lines) {
      const code = await this.products.undeliverable(tx, { orderId, lineId: uid, terms, now })
      if (code === null) continue
      this.logger.warn({
        message: 'A paid product can no longer be delivered. The money goes back.',
        code,
        paymentId: payment.id,
      })
      return false
    }
    await tx.$executeRaw`SAVEPOINT fulfil_orders`
    try {
      for (const { uid, orderId } of lines)
        await this.products.fulfil(tx, { orderId, lineId: uid, terms, actor: SYSTEM, now })
    } catch (err: unknown) {
      if (mayPass(err)) throw err
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT fulfil_orders`
      this.logger.errorWithCapture(
        {
          message: 'A paid product failed to be delivered. The money goes back.',
          code: 'FULFIL_FAILED_AT_PAID',
          paymentId: payment.id,
        },
        err,
      )
      return false
    }
    await tx.$executeRaw`RELEASE SAVEPOINT fulfil_orders`
    return true
  }

  /**
   * Online money that finds nothing left to settle goes back (§2.5, §13.13): per part, what its share no longer owes under
   * the order lock, because the desk took it while this payment was in flight or a cancellation wrote it down. The part
   * stays as it was started, a fact of the receipt; the refund takes back exactly that share's excess.
   */
  private async surplusOf(tx: TenantTx, payment: ConfirmablePayment): Promise<ShareCap[]> {
    const shareOf = (duePartId: string, bookingId: string | null) => `${duePartId}|${bookingId ?? ''}`
    const rows = await this.ledger.outstandingRows(tx, { orderIds: payment.parts.map((part) => part.orderId) })
    const owed = new Map(rows.map((row) => [shareOf(row.duePartId, row.bookingId), row.outstandingMinor]))
    return payment.parts.flatMap(({ orderDuePartId, bookingId, amountMinor }): ShareCap[] => {
      const left = owed.get(shareOf(orderDuePartId, bookingId)) ?? 0
      return amountMinor > left ? [{ orderDuePartId, bookingId, amountMinor: amountMinor - left }] : []
    })
  }

  /** `PAID` is final at the gateway, so a `cancelled` after it changes nothing and is logged (§5.3). */
  private async applyCancelled(
    tx: TenantTx,
    payment: ConfirmablePayment,
    source: SyncSource,
  ): Promise<GatewayEventOutcome> {
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: [PaymentStatus.created, PaymentStatus.pending] } },
      data: { status: PaymentStatus.cancelled },
    })
    if (count === 0) {
      const { status } = await tx.payment.findUniqueOrThrow({ where: { id: payment.id }, select: { status: true } })
      if (status !== PaymentStatus.paid) return GatewayEventOutcome.duplicate
      this.logger.errorWithCapture({
        message: 'The gateway reads a paid payment as cancelled. Nothing was changed.',
        code: 'PAYMENT_CANCELLED_AFTER_PAID',
        paymentId: payment.id,
        source,
      })
      return GatewayEventOutcome.mismatch
    }
    if (payment.heldOrderId !== null) await this.bookingPayments.shortenHold(tx, payment.heldOrderId, new Date())
    return GatewayEventOutcome.processed
  }
}
