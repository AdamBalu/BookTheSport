import { HttpStatus, Injectable } from '@nestjs/common'

import {
  BookingStatus,
  Currency,
  DuePartPurpose,
  OrderLineKind,
  OrderStatus,
  PaymentStatus,
  Prisma,
} from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { TenantTx } from '../settlement/settlement.port'
import { OrderLineDraft, PRICE_LINE_KINDS } from './order-lines'

export type { OrderLineDraft } from './order-lines'
export { currentPriceLines, linesFromQuote, PRICE_LINE_KINDS, reversalOf, TOTAL_LINE_KINDS } from './order-lines'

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

/** The stored statuses of a confirmed booking whose price may still be written or re-planned (reception-calendar §2.4). */
const CONFIRMED_STATUSES: readonly BookingStatus[] = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]

/**
 * An open order every booking of which has ended (`cancelled`, `expired` or `no_show`) and that carries no fee part (design
 * §18.5): the only order that becomes `cancelled`. One booking of several ending leaves its order `open`.
 */
export const endedOrderWhere = (orderId: string): Prisma.OrderWhereInput => ({
  id: orderId,
  status: OrderStatus.open,
  bookings: { none: { status: { notIn: [BookingStatus.cancelled, BookingStatus.expired, BookingStatus.no_show] } } },
  dueParts: { none: { purpose: DuePartPurpose.fee } },
})

/** A gateway payment still on its way (payments design §2.5). */
export const LIVE_PAYMENT_STATUSES: readonly PaymentStatus[] = [PaymentStatus.created, PaymentStatus.pending]

/** How long reconcile keeps asking about a payment (payments design §5.5). */
const RECONCILE_DAYS = 8
const DAY_MS = 86_400_000

/**
 * The payments that protect a stale hold from the sweep (plan P5): live, and young enough for reconcile to still settle
 * them, so a payment it has given up on cannot pin a hold forever.
 */
export const protectingPaymentWhere = (now: Date): Prisma.PaymentWhereInput => ({
  status: { in: [...LIVE_PAYMENT_STATUSES] },
  createdAt: { gte: new Date(now.getTime() - RECONCILE_DAYS * DAY_MS) },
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
  /**
   * Payments design §6: every order a money write touches, in ascending id, first in the transaction. The same row lock
   * the booking paths take, so a payment and a cancellation of one order never interleave.
   */
  async lockOrders(tx: TenantTx, orderIds: readonly string[]): Promise<void> {
    for (const orderId of [...new Set(orderIds)].sort())
      await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`
  }

  /**
   * A live gateway payment freezes its order's draft (plan P5): 409 `PAYMENT_IN_PROGRESS`. The caller took the order
   * lock first, because the check holds only under it.
   */
  async assertNoLivePayment(tx: TenantTx, orderId: string): Promise<void> {
    const live = await tx.payment.count({ where: { heldOrderId: orderId, status: { in: [...LIVE_PAYMENT_STATUSES] } } })
    if (live > 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PAYMENT_IN_PROGRESS,
        'A payment for this order is in progress: finish or cancel it first.',
      )
  }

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
   * A new `open` order with one `product` line and one `charge` part due now (passes design §8.2). No booking, and it
   * posts nothing: until it is fulfilled the order owes nothing and shows nowhere. `lineId` is the line's `uid`, what a
   * holding references.
   */
  async createProductOrder(
    tx: TenantTx,
    input: {
      centreId: string
      payerProfileId: string
      currency: Currency
      createdByStaffId: string | null
      productId: string
      label: string
      amountMinor: number
      vatRateBp: number
      dueAt: Date
      updatedBy: UpdatedBy
    },
  ): Promise<{ orderId: string; lineId: string; duePartId: string }> {
    const { centreId, updatedBy, amountMinor } = input
    const order = await tx.order.create({
      data: {
        centreId,
        customerProfileId: input.payerProfileId,
        createdByStaffId: input.createdByStaffId,
        currency: input.currency,
        updatedBy,
        lines: {
          create: [
            {
              kind: OrderLineKind.product,
              productId: input.productId,
              label: input.label,
              quantity: 1,
              unitPriceMinor: amountMinor,
              amountMinor,
              vatRateBp: input.vatRateBp,
              updatedBy,
            },
          ],
        },
        dueParts: {
          create: [{ seq: 1, purpose: DuePartPurpose.charge, amountMinor, dueAt: input.dueAt, updatedBy }],
        },
      },
      select: { id: true, lines: { select: { uid: true } }, dueParts: { select: { id: true } } },
    })
    const [line] = order.lines
    const [part] = order.dueParts
    if (!line || !part) throw new Error('A product order is created with its line and its due part.')
    return { orderId: order.id, lineId: line.uid, duePartId: part.id }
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
    await this.lockOrders(tx, [orderId])
    await this.assertNoLivePayment(tx, orderId)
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
    await tx.orderLine.createMany({ data: input.lines.map((line) => ({ ...line, centreId, orderId, updatedBy })) })
    // In place: an earlier payment attempt's parts still name this row (payments design §2.5, a retry after a cancel).
    await tx.orderDuePart.updateMany({ where: { orderId, seq: 1 }, data: { ...input.part, updatedBy } })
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
   * The revision-0 lines of an order whose booking was created confirmed (a desk booking, reception-calendar design
   * §8.2): the order has no lines yet and every booking of it is confirmed (409 `CONFLICT` otherwise). Only price lines;
   * a fee is `addFee`'s.
   */
  async writeConfirmed(
    tx: TenantTx,
    orderId: string,
    input: { lines: readonly OrderLineDraft[]; updatedBy: UpdatedBy },
  ): Promise<void> {
    if (!input.lines.every((line) => PRICE_LINE_KINDS.includes(line.kind)))
      throw conflict('Only price lines are written at confirmation.')
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { centreId: true, bookings: { select: { status: true } }, _count: { select: { lines: true } } },
    })
    if (!allConfirmed(order.bookings)) throw conflict('Lines are written only for the order of a confirmed booking.')
    if (order._count.lines > 0) throw conflict('The order already has its lines.')
    const { centreId } = order
    const { updatedBy } = input
    await tx.orderLine.createMany({
      data: input.lines.map((line) => ({ ...line, centreId, orderId, revision: 0, updatedBy })),
    })
  }

  /**
   * A move re-priced a confirmed booking (reception-calendar design §2.4; lines are append-only from confirmation): the
   * `reversal` of each price line of the current revision, then the new quote's lines, all at `revision` = current + 1.
   * Refused (409 `CONFLICT`) unless the booking belongs to the order and is confirmed, `revision` is the next one, the
   * reversals are `reversal` lines that negate exactly the current lines, and the lines are the booking's price lines.
   */
  async appendRevision(
    tx: TenantTx,
    orderId: string,
    input: {
      bookingId: string
      revision: number
      reversals: readonly OrderLineDraft[]
      lines: readonly OrderLineDraft[]
      updatedBy: UpdatedBy
    },
  ): Promise<void> {
    const { bookingId, revision, updatedBy } = input
    const ofBooking = (line: OrderLineDraft) => line.bookingId === bookingId
    if (!input.lines.every((line) => PRICE_LINE_KINDS.includes(line.kind) && ofBooking(line)))
      throw conflict("A revision's lines are the booking's price lines.")
    if (!input.reversals.every((line) => line.kind === OrderLineKind.reversal && ofBooking(line)))
      throw conflict('A revision reverses with reversal lines of the booking.')
    const booking = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, orderId },
      select: {
        centreId: true,
        status: true,
        orderLines: {
          where: { kind: { in: [...PRICE_LINE_KINDS] } },
          select: { revision: true, amountMinor: true },
          orderBy: { revision: 'desc' },
        },
      },
    })
    if (!CONFIRMED_STATUSES.includes(booking.status))
      throw conflict('A revision is appended only to a confirmed booking.')
    const current = booking.orderLines[0]?.revision ?? 0
    if (revision !== current + 1) throw conflict('A revision follows the current one.')
    const currentLines = booking.orderLines.filter((line) => line.revision === current)
    if (
      currentLines.length === 0 ||
      input.reversals.length !== currentLines.length ||
      sumOf(input.reversals) !== -sumOf(currentLines)
    )
      throw conflict('The reversals negate the current revision.')
    const { centreId } = booking
    await tx.orderLine.createMany({
      data: [...input.reversals, ...input.lines].map((line) => ({ ...line, centreId, orderId, revision, updatedBy })),
    })
  }

  /**
   * A move re-plans the order's single `charge` due part in place (reception-calendar design §2.4, ERD Choice 61): its
   * amount, and its due time when one is given (a pay-later booking's new end; null keeps it). A settlement allocated
   * to the part stays attached. A sibling court that has ended (cancelled, no-show) leaves its lines and any fee part
   * as they are: only the charge changes. An imported debt's part, from `DEBT_SEQ_FROM`, is no charge of this order and
   * stays too. Refused (409 `CONFLICT`) unless the order has a confirmed booking and no hold (held, expired), and exactly
   * one `charge` part.
   */
  async replanCharge(
    tx: TenantTx,
    orderId: string,
    input: { amountMinor: number; dueAt: Date | null; updatedBy: UpdatedBy },
  ): Promise<{ duePartId: string }> {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0)
      throw new Error('A due part amount is a non-negative integer.')
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { bookings: { select: { status: true } }, dueParts: { select: { id: true, purpose: true, seq: true } } },
    })
    const statuses = order.bookings.map((booking) => booking.status)
    if (!statuses.some((status) => CONFIRMED_STATUSES.includes(status)) || statuses.some(isHoldStatus))
      throw conflict('Only the charge of a confirmed booking is re-planned.')
    const [part, ...others] = order.dueParts.filter(
      (duePart) => duePart.purpose === DuePartPurpose.charge && duePart.seq < DEBT_SEQ_FROM,
    )
    if (!part || others.length > 0) throw conflict('Only an order with one charge part is re-planned.')
    await tx.orderDuePart.update({
      where: { id: part.id },
      data: {
        amountMinor: input.amountMinor,
        updatedBy: input.updatedBy,
        ...(input.dueAt === null ? {} : { dueAt: input.dueAt }),
      },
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

/**
 * Where a debt's due part starts (data migration design §7.2, M30). A debt of kind `charge` on a past booking's order has
 * purpose `charge`, and every reader of an order's charge part takes the lowest `seq` with that purpose. So a part from here
 * on is never taken for it, and a charge part a later load adds to that order still comes first.
 */
export const DEBT_SEQ_FROM = 1_000

const conflict = (message: string): AppException =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, message)

const isHoldStatus = (status: BookingStatus): boolean => NO_FEE_STATUSES.includes(status)

const allConfirmed = (bookings: readonly { status: BookingStatus }[]): boolean =>
  bookings.length > 0 && bookings.every((b) => CONFIRMED_STATUSES.includes(b.status))

const sumOf = (lines: readonly { amountMinor: number }[]): number => lines.reduce((sum, l) => sum + l.amountMinor, 0)
