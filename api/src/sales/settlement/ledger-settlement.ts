import { Injectable } from '@nestjs/common'

import { ActorKind, DuePartPurpose, LedgerTransactionKind } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import {
  chargeWrittenOffByBooking,
  creditAvailable,
  creditBalance,
  creditBalancesOf,
  creditToppedUp,
  feeBalanceByBooking,
  outstandingByBooking,
  owedByBooking,
  owedRows,
  paidByOf,
  payableByOrder,
  payableRows,
  settledByBooking,
  settledByOrder,
} from '../ledger/balances'
import { LedgerService } from '../ledger/ledger.service'
import {
  adjustmentEntries,
  benefitEntries,
  chargeEntries,
  EntryDraft,
  LedgerActor,
  writeDownEntries,
  writeDownOf,
} from '../ledger/posting'
import { TOTAL_LINE_KINDS } from '../orders/order-lines'
import { RefundsService } from '../refunds/refunds.service'
import {
  FeeBalance,
  OutstandingDuePart,
  PaidBy,
  RefundRequest,
  RefundSplit,
  Settlement,
  TenantTx,
} from './settlement.port'

/** A booking ended: what `bookingCancelled` and `bookingNoShow` both post (payments design §2.3). */
interface BookingEnded {
  orderId: string
  bookingId: string
  feeMinor: number
  refundMinor: number
  feeDuePartId: string | null
}

/** A confirmed benefit-card use, or its undo. */
interface BenefitUseEvent {
  orderId: string
  bookingId: string
  providerId: string
  coveredMinor: number
}

/**
 * The `SETTLEMENT` binding (ADR-0005, payments design §2.2, §2.3): every figure is a query over the ledger's entries and
 * every hook a posting, in the booking's transaction. It reads the booking tables through Prisma only, never
 * `src/booking` (depcruise `sales-not-to-booking`). Refunds are `RefundsService`'s.
 */
@Injectable()
export class LedgerSettlement implements Settlement {
  constructor(
    private readonly ledger: LedgerService,
    private readonly actors: ActorContextStore,
    private readonly refunds: RefundsService,
  ) {}

  settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
    return settledByOrder(tx, orderIds)
  }

  settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
    return settledByBooking(tx, bookingIds)
  }

  paidByOf(tx: TenantTx, bookingId: string): Promise<PaidBy> {
    return paidByOf(tx, bookingId)
  }

  async payableOf(tx: TenantTx, orderId: string): Promise<number> {
    return (await payableRows(tx, orderId)).reduce((sum, row) => sum + row.outstandingMinor, 0)
  }

  payableByOrder(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
    return payableByOrder(tx, orderIds)
  }

  outstandingByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
    return outstandingByBooking(tx, bookingIds)
  }

  chargeWrittenOffByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
    return chargeWrittenOffByBooking(tx, bookingIds)
  }

  feeBalanceByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, FeeBalance>> {
    return feeBalanceByBooking(tx, bookingIds)
  }

  owedByBooking(tx: TenantTx, bookingIds: readonly string[], now: Date): Promise<Map<string, number>> {
    return owedByBooking(tx, bookingIds, now)
  }

  async owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    return (await this.owedPastDueOf(tx, [profileId], now)).get(profileId) ?? 0
  }

  async owedPastDueOf(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<Map<string, number>> {
    const owed = new Map<string, number>(profileIds.map((id) => [id, 0]))
    for (const row of await owedRows(tx, profileIds, now))
      owed.set(row.profileId, (owed.get(row.profileId) ?? 0) + row.outstandingMinor)
    return owed
  }

  /** The same rows as `owedPastDue`, leaving out the rows of the booking itself. */
  async otherDebtMany(
    tx: TenantTx,
    items: readonly { bookingId: string; profileId: string }[],
    now: Date,
  ): Promise<Map<string, number>> {
    const rows = await owedRows(tx, [...new Set(items.map((item) => item.profileId))], now)
    return new Map(
      items.map((item) => [
        item.bookingId,
        rows
          .filter((row) => row.profileId === item.profileId && row.bookingId !== item.bookingId)
          .reduce((sum, row) => sum + row.outstandingMinor, 0),
      ]),
    )
  }

  creditBalance(tx: TenantTx, profileId: string): Promise<number> {
    return creditBalance(tx, profileId)
  }

  creditAvailable(tx: TenantTx, profileId: string, now: Date): Promise<number> {
    return creditAvailable(tx, profileId, now)
  }

  creditToppedUp(tx: TenantTx, profileId: string): Promise<number> {
    return creditToppedUp(tx, profileId)
  }

  creditBalancesOf(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, number>> {
    return creditBalancesOf(tx, profileIds)
  }

  /** `owedPastDue` per due part; a part's booking is named when one booking is all that is owed of it. */
  async outstandingPastDue(tx: TenantTx, profileId: string, now: Date): Promise<OutstandingDuePart[]> {
    const parts = new Map<string, OutstandingDuePart>()
    for (const { duePartId, bookingId, outstandingMinor } of await owedRows(tx, [profileId], now)) {
      const part = parts.get(duePartId)
      parts.set(
        duePartId,
        part === undefined
          ? { duePartId, bookingId, outstandingMinor }
          : { duePartId, bookingId: null, outstandingMinor: part.outstandingMinor + outstandingMinor },
      )
    }
    return [...parts.values()]
  }

  refund(tx: TenantTx, req: RefundRequest): Promise<'done' | 'unsupported'> {
    return this.refunds.request(tx, req, this.actor())
  }

  canRefund(
    tx: TenantTx,
    req: Pick<RefundRequest, 'orderId' | 'bookingId' | 'amountMinor' | 'target' | 'initiator'>,
  ): Promise<boolean> {
    return this.refunds.canRequest(tx, req)
  }

  refundSplit(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundSplit> {
    return this.refunds.splitByTender(tx, req)
  }

  issueRefundDocuments(tx: TenantTx, e: { orderId: string; bookingId: string }): Promise<void> {
    return this.refunds.issueDocuments(tx, e)
  }

  async orderTotal(tx: TenantTx, orderId: string): Promise<number> {
    const bookings = await this.bookingTotals(tx, orderId)
    return bookings.reduce((sum, booking) => sum + booking.totalMinor, 0)
  }

  private async bookingTotals(
    tx: TenantTx,
    orderId: string,
  ): Promise<{ bookingId: string | null; totalMinor: number }[]> {
    const groups = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: { orderId, kind: { in: [...TOTAL_LINE_KINDS] } },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    return groups.map((group) => ({ bookingId: group.bookingId, totalMinor: group._sum.amountMinor ?? 0 }))
  }

  async bookingConfirmed(tx: TenantTx, e: { orderId: string; totalMinor: number }): Promise<void> {
    const bookings = await this.bookingTotals(tx, e.orderId)
    if (bookings.reduce((sum, booking) => sum + booking.totalMinor, 0) !== e.totalMinor)
      throw new Error("An order charge is the sum of its bookings' lines.")
    if (e.totalMinor === 0) return
    await this.post(
      tx,
      LedgerTransactionKind.order_charge,
      chargeEntries(e.orderId, await this.chargePartOf(tx, e.orderId), bookings),
    )
  }

  bookingCancelled(tx: TenantTx, e: BookingEnded): Promise<void> {
    return this.bookingEnded(tx, e)
  }

  bookingNoShow(tx: TenantTx, e: BookingEnded): Promise<void> {
    return this.bookingEnded(tx, e)
  }

  async bookingMoved(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; fromTotalMinor: number; toTotalMinor: number; chargeDuePartId: string },
  ): Promise<void> {
    await this.post(
      tx,
      LedgerTransactionKind.order_adjustment,
      adjustmentEntries(
        e.orderId,
        { orderDuePartId: e.chargeDuePartId, bookingId: e.bookingId },
        e.toTotalMinor - e.fromTotalMinor,
      ),
    )
  }

  benefitCardsConfirmed(tx: TenantTx, e: BenefitUseEvent): Promise<void> {
    return this.postBenefit(tx, e, e.coveredMinor)
  }

  benefitCardsUndone(tx: TenantTx, e: BenefitUseEvent): Promise<void> {
    return this.postBenefit(tx, e, -e.coveredMinor)
  }

  /**
   * The write-down of payments design §2.3, read after `refund` ran, so `settledByBooking` is already S − R. One sibling
   * ending never touches another's entries: everything is on this booking.
   */
  private async bookingEnded(tx: TenantTx, e: BookingEnded): Promise<void> {
    const { _sum } = await tx.orderLine.aggregate({
      where: { bookingId: e.bookingId, kind: { in: [...TOTAL_LINE_KINDS] } },
      _sum: { amountMinor: true },
    })
    const amounts = writeDownOf({
      totalMinor: _sum.amountMinor ?? 0,
      settledMinor: (await settledByBooking(tx, [e.bookingId])).get(e.bookingId) ?? 0,
      refundMinor: e.refundMinor,
      feeMinor: e.feeMinor,
    })
    if (amounts.writeDownMinor === 0 && amounts.debtMinor === 0) return
    await this.post(
      tx,
      LedgerTransactionKind.order_adjustment,
      writeDownEntries(
        e.orderId,
        e.bookingId,
        { chargeDuePartId: await this.chargePartOf(tx, e.orderId), feeDuePartId: e.feeDuePartId },
        amounts,
      ),
    )
  }

  private async postBenefit(tx: TenantTx, e: BenefitUseEvent, amountMinor: number): Promise<void> {
    if (amountMinor === 0) return
    await this.post(
      tx,
      LedgerTransactionKind.benefit_settlement,
      benefitEntries(
        e.orderId,
        { orderDuePartId: await this.chargePartOf(tx, e.orderId), bookingId: e.bookingId },
        e.providerId,
        amountMinor,
      ),
    )
  }

  private async chargePartOf(tx: TenantTx, orderId: string): Promise<string> {
    const { id } = await tx.orderDuePart.findFirstOrThrow({
      where: { orderId, purpose: DuePartPurpose.charge },
      select: { id: true },
      orderBy: { seq: 'asc' },
    })
    return id
  }

  private async post(tx: TenantTx, kind: LedgerTransactionKind, entries: readonly EntryDraft[]): Promise<void> {
    await this.ledger.post(tx, { kind, actor: this.actor(), occurredAt: new Date(), entries })
  }

  /** Who caused the posting, as the request established it; a customer's account never lands on an append-only row. */
  private actor(): LedgerActor {
    const actor = this.actors.find()
    if (actor === null) return { kind: ActorKind.system, staffId: null }
    if (actor.staff !== null) return { kind: ActorKind.staff, staffId: actor.staff.staffMemberId }
    return { kind: actor.support === null ? ActorKind.customer : ActorKind.platform_admin, staffId: null }
  }
}
