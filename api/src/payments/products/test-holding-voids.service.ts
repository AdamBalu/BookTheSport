import { Injectable } from '@nestjs/common'

import { OrderLineKind, PaymentStatus, Prisma, Tender } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { HoldingRef, HoldingSale, HoldingVoids } from '../../products/holdings/holding-voids.service'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { addSpent, TestDrawsSpent } from '../../sales/credit/credit-top-ups.service'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { TenantTx } from '../../sales/settlement/settlement.port'

/** A paid sale of a product in test mode, on the gateway or drawn from credit, not yet taken back. */
const TEST_SALE = {
  status: PaymentStatus.paid,
  testMode: true,
  tender: { in: [Tender.gateway, Tender.credit] },
  testCreditVoidedAt: null,
  parts: { some: { order: { lines: { some: { kind: OrderLineKind.product } } } } },
} satisfies Prisma.PaymentWhereInput

const LIVE_HOLDING = { where: { voidedAt: null }, select: { id: true } } as const

/** One test payment of a sale. */
interface SalePayment {
  id: string
  tender: Tender
  customerProfile: { id: string; mergedIntoId: string | null }
}

interface SwitchActor {
  actor: Parameters<LedgerService['post']>[1]['actor']
  updatedBy: string
  now: Date
}

interface TestHoldingsTaken {
  holdingCount: number
  voidedMinor: number
  debtCount: number
  /** Courts still to come that stood on a voided holding: they owe again, for the caller's `syncPaid`. */
  bookingIds: string[]
}

/**
 * Going live, for what test money bought (credit design §2.9, plan's running notes): a holding paid by test payments and
 * nothing else, on a gateway or drawn from credit, is voided with no refund. Its uses and draws on courts still to come
 * return, a court already played stays settled, and what it still held leaves the order: against `gateway_clearing`, or back
 * on the balance a draw came from, ahead of the credit walk. Real money beside the test payments keeps the holding, which
 * can't be split: only the test share is taken back, so the order owes it. A voucher staff voided before the switch has its
 * draws walked all the same. Runs in the switch's transaction, or its preview's.
 */
@Injectable()
export class TestHoldingVoids {
  constructor(
    private readonly orders: OrdersService,
    private readonly voids: HoldingVoids,
    private readonly tenders: ProductsTenders,
    private readonly refunds: RefundsService,
    private readonly audit: AuditService,
  ) {}

  async voidAll(tx: TenantTx, who: SwitchActor, spent: TestDrawsSpent): Promise<TestHoldingsTaken> {
    const sales = await tx.payment.findMany({
      where: TEST_SALE,
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        tender: true,
        customerProfile: { select: { id: true, mergedIntoId: true } },
        parts: {
          where: { order: { lines: { some: { kind: OrderLineKind.product } } } },
          select: { orderId: true },
          take: 1,
        },
      },
    })
    await this.orders.lockOrders(
      tx,
      sales.flatMap((sale) => sale.parts.map((part) => part.orderId)),
    )
    const taken: TestHoldingsTaken = { holdingCount: 0, voidedMinor: 0, debtCount: 0, bookingIds: [] }
    const byOrder = new Map<string, SalePayment[]>()
    for (const { parts, ...payment } of sales)
      for (const { orderId } of parts) byOrder.set(orderId, [...(byOrder.get(orderId) ?? []), payment])
    for (const [orderId, payments] of byOrder) await this.takeBack(tx, orderId, payments, who, taken, spent)
    return { ...taken, bookingIds: [...new Set(taken.bookingIds)] }
  }

  private async takeBack(
    tx: TenantTx,
    orderId: string,
    payments: readonly SalePayment[],
    who: SwitchActor,
    taken: TestHoldingsTaken,
    spent: TestDrawsSpent,
  ): Promise<void> {
    const ref = await this.holdingOf(tx, orderId)
    if (ref === null) {
      const held = await this.returnToVoidedVoucher(tx, orderId, who, taken)
      if (held !== null) await this.takeOff(tx, orderId, payments, held, who, taken, spent)
      else await this.leave(tx, orderId, payments, spent)
      return
    }
    const { testMinor, besideMinor } = await this.refunds.testSaleMoneyOf(
      tx,
      payments.map(({ id }) => id),
      orderId,
    )
    const wholeMinor = [...testMinor.values()].reduce((sum, minor) => sum + minor, 0)
    if (wholeMinor === 0) return
    if (besideMinor > 0) {
      await this.takeOff(tx, orderId, payments, wholeMinor, who, taken, spent)
      taken.debtCount += 1
      return
    }
    const sale = await this.voids.saleOf(tx, ref)
    await this.voids.lockForSwitch(tx, ref, who.now)
    taken.bookingIds.push(...(await this.returnWhatIsToCome(tx, ref, sale, who)))
    const held = await this.voids.voidAtSwitch(tx, ref, sale, { ...who, amountMinor: wholeMinor })
    await this.takeOff(tx, orderId, payments, held, who, taken, spent)
    taken.holdingCount += 1
  }

  /**
   * Up to `heldMinor` off the order, a draw's money first: a customer's balance gets back what it can, and gateway money was
   * never anyone's. Every payment is stamped, and what a draw keeps on what was played stays spent, for the credit walk.
   */
  private async takeOff(
    tx: TenantTx,
    orderId: string,
    payments: readonly SalePayment[],
    heldMinor: number,
    who: SwitchActor,
    taken: TestHoldingsTaken,
    spent: TestDrawsSpent,
  ): Promise<void> {
    const { testMinor } = await this.refunds.testSaleMoneyOf(
      tx,
      payments.map(({ id }) => id),
      orderId,
    )
    const drawsFirst = [...payments].sort(
      (a, b) => Number(b.tender === Tender.credit) - Number(a.tender === Tender.credit),
    )
    let left = heldMinor
    for (const { id, tender, customerProfile } of drawsFirst) {
      const has = testMinor.get(id) ?? 0
      const voided = await this.refunds.voidTestSale(tx, id, Math.min(left, has), who.actor, who.now)
      left -= voided
      taken.voidedMinor += voided
      if (tender === Tender.credit) addSpent(spent, customerProfile.mergedIntoId ?? customerProfile.id, has - voided)
    }
  }

  /** Nothing of this order is taken back, so what a draw still holds on it stays spent, for the credit walk. */
  private async leave(
    tx: TenantTx,
    orderId: string,
    payments: readonly SalePayment[],
    spent: TestDrawsSpent,
  ): Promise<void> {
    const { testMinor } = await this.refunds.testSaleMoneyOf(
      tx,
      payments.map(({ id }) => id),
      orderId,
    )
    for (const { id, tender, customerProfile } of payments)
      if (tender === Tender.credit)
        addSpent(spent, customerProfile.mergedIntoId ?? customerProfile.id, testMinor.get(id) ?? 0)
  }

  /**
   * A voucher staff voided before the switch (test money bought it, and nothing real): what a court still to come drew from
   * it goes back on it and the court owes, every draw is stamped, so no later refund makes credit of it, and what came back
   * leaves the dead voucher. Answers that amount, or null when this order holds no such voucher. Not a holding the switch
   * voids, so it doesn't count as one.
   */
  private async returnToVoidedVoucher(
    tx: TenantTx,
    orderId: string,
    who: SwitchActor,
    taken: TestHoldingsTaken,
  ): Promise<number | null> {
    const line = await tx.orderLine.findFirst({
      where: { orderId, kind: OrderLineKind.product },
      select: { giftVouchers: { where: { voidedAt: { not: null } }, select: { id: true } } },
    })
    const [voucher] = line?.giftVouchers ?? []
    if (!voucher) return null
    const real = await tx.paymentPart.count({
      where: { orderId, payment: { status: PaymentStatus.paid, testMode: false } },
    })
    if (real > 0) return null
    const ref: HoldingRef = { kind: 'voucher', id: voucher.id }
    const sale = await this.voids.saleOf(tx, ref)
    await this.voids.lockForSwitch(tx, ref, who.now)
    taken.bookingIds.push(...(await this.returnWhatIsToCome(tx, ref, sale, who)))
    return this.voids.drainVoided(tx, voucher.id, sale, who)
  }

  /** The order's one product line, by what it sold; null when it delivered nothing or that is already voided. */
  private async holdingOf(tx: TenantTx, orderId: string): Promise<HoldingRef | null> {
    const line = await tx.orderLine.findFirst({
      where: { orderId, kind: OrderLineKind.product },
      select: { passes: LIVE_HOLDING, giftVouchers: LIVE_HOLDING, memberships: LIVE_HOLDING },
    })
    const [pass] = line?.passes ?? []
    if (pass) return { kind: 'pass', id: pass.id }
    const [voucher] = line?.giftVouchers ?? []
    if (voucher) return { kind: 'voucher', id: voucher.id }
    const [membership] = line?.memberships ?? []
    return membership ? { kind: 'membership', id: membership.id } : null
  }

  /** Uses and draws on courts still to come go back as a free cancel would return them; the bookings then owe. */
  private async returnWhatIsToCome(
    tx: TenantTx,
    ref: HoldingRef,
    sale: HoldingSale,
    { actor, updatedBy, now }: SwitchActor,
  ): Promise<string[]> {
    if (ref.kind === 'voucher') return (await this.refunds.voidTestVoucherDraws(tx, ref.id, actor, now)).bookingIds
    const courts = await this.voids.courtsToCome(tx, ref, now)
    await this.orders.lockOrders(
      tx,
      courts.map((court) => court.orderId),
    )
    const bookingIds: string[] = []
    for (const { bookingId } of courts) {
      const returned = await this.tenders.returnUses(tx, { bookingId, centreId: sale.centreId }, actor, now)
      if (returned === null) continue
      bookingIds.push(bookingId)
      await this.audit.recordAs(
        tx,
        sale.centreId,
        {
          entityType: 'Pass',
          entityId: returned.passId,
          oldValues: {},
          newValues: { action: 'returned', bookingId, uses: returned.uses },
          anchors: { customerProfileId: sale.customerProfileId },
        },
        actor.kind,
        updatedBy,
      )
    }
    return bookingIds
  }
}
