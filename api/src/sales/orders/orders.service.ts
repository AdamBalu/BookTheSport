import { HttpStatus, Injectable } from '@nestjs/common'

import { BookingStatus, Currency, DuePartPurpose, OrderLineKind, OrderStatus, Prisma } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { TenantTx } from '../settlement/settlement.port'
import { OrderLineDraft } from './order-lines'

export type { OrderLineDraft } from './order-lines'
export { linesFromQuote } from './order-lines'

/** An instalment before it is written (ERD Choice 45); `seq` is assigned by the order. */
export interface DuePartDraft {
  purpose: DuePartPurpose
  amountMinor: number
  dueAt: Date
}

/** The lines `addFee` writes (design §2.3): a late cancellation's or a no-show's fee. */
const FEE_LINE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]

/** The bookings whose order takes no fee: holds, live or ended (T3 review L3). */
const NO_FEE_STATUSES: readonly BookingStatus[] = [BookingStatus.held, BookingStatus.expired]

/**
 * An open order every booking of which has ended (`cancelled` or `expired`) and that carries no fee part (design
 * §18.5): the only order that becomes `cancelled`. One booking of several ending leaves its order `open`.
 */
export const endedOrderWhere = (orderId: string): Prisma.OrderWhereInput => ({
  id: orderId,
  status: OrderStatus.open,
  bookings: { none: { status: { notIn: [BookingStatus.cancelled, BookingStatus.expired] } } },
  dueParts: { none: { purpose: DuePartPurpose.fee } },
})

/** The actor's `UserAccount` id for the audit column; null for the system (the hold sweep). */
type UpdatedBy = string | null

/**
 * Orders, their lines and due parts (customer-booking design §2.3). A booking's order is a draft while the booking is
 * held: its lines and due parts are replaced only then and are immutable from confirmation (ERD Choice 44, PRC-7).
 * Every method takes the caller's tenant transaction; whether money was settled is the `SETTLEMENT` port's business.
 *
 * A booking order is written in three steps, because the order, the booking and the lines reference each other in a
 * cycle: `createDraft` (the order and its first due part), the booking insert, then `replaceDraft` with the lines.
 */
@Injectable()
export class OrdersService {
  /** A new `open` order with one due part (seq 1). */
  async createDraft(
    tx: TenantTx,
    input: {
      centreId: string
      payerProfileId: string
      currency: Currency
      createdByStaffId: string | null
      part: DuePartDraft
      updatedBy: UpdatedBy
    },
  ): Promise<{ id: string }> {
    const { centreId, updatedBy } = input
    return tx.order.create({
      data: {
        centreId,
        customerProfileId: input.payerProfileId,
        createdByStaffId: input.createdByStaffId,
        currency: input.currency,
        updatedBy,
        dueParts: { create: [{ ...input.part, seq: 1, updatedBy }] },
      },
      select: { id: true },
    })
  }

  /**
   * Replaces the lines and the due parts of an order whose bookings are all live holds: stored `held` and
   * `holdExpiresAt > now` (409 `BOOKING_NOT_HELD` otherwise, also for an order without a booking). The draft becomes
   * the quote that is shown or confirmed. The guard is a read: it only holds when the caller changes the booking in
   * the same transaction with a version-checked update (`where: { id, version, status: held }`), so a confirmation or
   * an expiry that won the race makes the caller's update fail and the whole transaction, this replacement included,
   * roll back (PRC-7: confirmed lines are immutable).
   */
  async replaceDraft(
    tx: TenantTx,
    orderId: string,
    input: { lines: readonly OrderLineDraft[]; part: DuePartDraft; updatedBy: UpdatedBy; now: Date },
  ): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { centreId: true, bookings: { select: { status: true, holdExpiresAt: true } } },
    })
    const live = (b: { status: BookingStatus; holdExpiresAt: Date | null }) =>
      b.status === BookingStatus.held && b.holdExpiresAt !== null && b.holdExpiresAt > input.now
    if (order.bookings.length === 0 || !order.bookings.every(live)) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.BOOKING_NOT_HELD,
        'The order of a booking can be changed only while the booking is held.',
      )
    }
    const { centreId } = order
    const { updatedBy } = input
    await tx.orderLine.deleteMany({ where: { orderId } })
    await tx.orderDuePart.deleteMany({ where: { orderId } })
    await tx.orderLine.createMany({ data: input.lines.map((line) => ({ ...line, centreId, orderId, updatedBy })) })
    await tx.orderDuePart.create({ data: { ...input.part, centreId, orderId, seq: 1, updatedBy } })
  }

  /**
   * A fee on a confirmed booking (a late cancellation; a no-show at the desk): one more line, and the due part for what
   * the settlement does not cover (null when it covers all of it). Returns the new due part's id, or null. Only a
   * `cancellation_fee` or `no_show_fee` line, and only on the order of a booking that was confirmed (neither `held`
   * nor `expired`; 409 `CONFLICT` otherwise): the draft of a hold is `replaceDraft`'s, and the price lines are frozen at confirmation.
   */
  async addFee(
    tx: TenantTx,
    orderId: string,
    input: { line: OrderLineDraft; part: DuePartDraft | null; updatedBy: UpdatedBy },
  ): Promise<{ duePartId: string | null }> {
    if (!FEE_LINE_KINDS.includes(input.line.kind))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CONFLICT,
        'Only a cancellation or no-show fee is added.',
      )
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        centreId: true,
        bookings: { select: { status: true } },
        dueParts: { select: { seq: true }, orderBy: { seq: 'desc' }, take: 1 },
      },
    })
    // A hold (live or ended: `expired`) never had a confirmed price to charge a fee on; `cancelled` and later are fine.
    if (order.bookings.length === 0 || order.bookings.some((b) => NO_FEE_STATUSES.includes(b.status)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CONFLICT,
        'A fee is added only to the order of a confirmed booking.',
      )
    const { centreId } = order
    const { updatedBy } = input
    await tx.orderLine.create({ data: { ...input.line, centreId, orderId, updatedBy } })
    if (!input.part) return { duePartId: null }
    const seq = (order.dueParts[0]?.seq ?? 0) + 1
    const part = await tx.orderDuePart.create({
      data: { ...input.part, centreId, orderId, seq, updatedBy },
      select: { id: true },
    })
    return { duePartId: part.id }
  }

  /**
   * An open order is cancelled once every booking of it has ended without a fee (`endedOrderWhere`); any other order,
   * one with a booking still active included, is left as is.
   */
  async cancel(tx: TenantTx, orderId: string, updatedBy: UpdatedBy): Promise<void> {
    await tx.order.updateMany({
      where: endedOrderWhere(orderId),
      data: { status: OrderStatus.cancelled, updatedBy },
    })
  }
}
