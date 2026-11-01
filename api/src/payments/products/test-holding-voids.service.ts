import { Injectable } from '@nestjs/common'

import { OrderLineKind, PaymentStatus, Prisma, Tender } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { HoldingRef, HoldingSale, HoldingVoids } from '../../products/holdings/holding-voids.service'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { TenantTx } from '../../sales/settlement/settlement.port'

/** A paid sale of a product on a test gateway, not yet taken back. */
const TEST_SALE = {
  status: PaymentStatus.paid,
  testMode: true,
  tender: Tender.gateway,
  testCreditVoidedAt: null,
  parts: { some: { order: { lines: { some: { kind: OrderLineKind.product } } } } },
} satisfies Prisma.PaymentWhereInput

const LIVE_HOLDING = { where: { voidedAt: null }, select: { id: true } } as const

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
 * Going live, for what test money bought (credit design §2.9, plan's running notes): a holding paid by a test gateway
 * payment and nothing else is voided with no refund. Its uses and draws on courts still to come return, a court already
 * played stays settled, and what it still held leaves the order against `gateway_clearing`. Real money beside the test
 * payment keeps the holding, which can't be split: only the test share is taken back, so the order owes it. Runs in the
 * switch's transaction, or its preview's; the stamp on the payment, and the holding's `voidedAt`, keep a later switch off.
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

  async voidAll(tx: TenantTx, who: SwitchActor): Promise<TestHoldingsTaken> {
    const sales = await tx.payment.findMany({
      where: TEST_SALE,
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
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
    for (const { id, parts } of sales) {
      const [part] = parts
      if (part !== undefined) await this.takeBack(tx, id, part.orderId, who, taken)
    }
    return { ...taken, bookingIds: [...new Set(taken.bookingIds)] }
  }

  private async takeBack(
    tx: TenantTx,
    paymentId: string,
    orderId: string,
    who: SwitchActor,
    taken: TestHoldingsTaken,
  ): Promise<void> {
    const ref = await this.holdingOf(tx, orderId)
    if (ref === null) return
    const { testMinor, besideMinor } = await this.refunds.testSaleMoneyOf(tx, paymentId, orderId)
    if (testMinor === 0) return
    if (besideMinor > 0) {
      taken.voidedMinor += await this.refunds.voidTestSale(tx, paymentId, testMinor, who.actor, who.now)
      taken.debtCount += 1
      return
    }
    const sale = await this.voids.saleOf(tx, ref)
    await this.voids.lockForSwitch(tx, ref, who.now)
    taken.bookingIds.push(...(await this.returnWhatIsToCome(tx, ref, sale, who)))
    const held = await this.voids.voidAtSwitch(tx, ref, sale, { ...who, amountMinor: testMinor })
    taken.voidedMinor += await this.refunds.voidTestSale(tx, paymentId, held, who.actor, who.now)
    taken.holdingCount += 1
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
    { actor, now }: SwitchActor,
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
      await this.audit.record(tx, {
        entityType: 'Pass',
        entityId: returned.passId,
        oldValues: {},
        newValues: { action: 'returned', bookingId, uses: returned.uses },
        anchors: { customerProfileId: sale.customerProfileId },
      })
    }
    return bookingIds
  }
}
