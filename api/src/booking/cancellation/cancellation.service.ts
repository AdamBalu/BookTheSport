import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingEventKind,
  BookingStatus,
  DuePartPurpose,
  FeeKind,
  NotificationKind,
  OrderLineKind,
  Prisma,
  RefundTarget,
} from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { OrdersService } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { effectiveStatus } from '../bookings/booking-status'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { BookingCaller } from '../me/booking-caller.service'
import { outboxRow } from '../outbox/outbox'
import { cancellationFeeAt, FeeTier, feeTiersOf } from './cancellation-fee'

/** The lines a booking's own price is made of: the fee base (architect's call 10). */
const PRICE_LINE_KINDS: readonly OrderLineKind[] = [
  OrderLineKind.court_time,
  OrderLineKind.surcharge,
  OrderLineKind.add_on,
]
/** Only a confirmed booking is cancelled by its customer online (design §5.3). */
const CANCELLABLE: readonly BookingStatus[] = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]
const MINUTE_MS = 60_000
/** The stored statuses of a booking that no longer takes place (an order's last one closes it). */
const ENDED: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

/** What the preview and the cancellation read of a booking: its status, start, policy version and price lines. */
export const CANCELLATION_SELECT = {
  id: true,
  centreId: true,
  orderId: true,
  bookerProfileId: true,
  resourceId: true,
  status: true,
  holdExpiresAt: true,
  startsAt: true,
  endsAt: true,
  version: true,
  cancellationPolicy: {
    select: {
      refundTarget: true,
      tiers: {
        select: { beforeStart: true, beforeStartUnit: true, feeKind: true, feeValue: true, noShow: true },
        where: { deletedAt: null },
        orderBy: { id: 'asc' },
      },
    },
  },
  orderLines: { select: { kind: true, amountMinor: true, vatRateBp: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.BookingSelect

export type CancellationRow = Prisma.BookingGetPayload<{ select: typeof CANCELLATION_SELECT }>

export type CancellationBlock = 'started' | 'not_active' | 'refund_unavailable'

/** BKG-6: what cancelling now costs under the booking's own policy version (design §4 `CancellationPreviewDto`). */
export interface CancellationPreview {
  allowed: boolean
  reason: CancellationBlock | null
  tiers: (FeeTier & { current: boolean })[]
  noShow: { feeKind: FeeKind; feeValue: number }
  feeMinor: number
  refundMinor: number
  refundTarget: RefundTarget
  becomesDebt: boolean
  freeUntil: Date | null
  /** The applicable tier's threshold, for the event's details; null when free. */
  tierBeforeStartMinutes: number | null
}

const notAllowed = (reason: CancellationBlock, message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CANCELLATION_NOT_ALLOWED, message, [reason])

/**
 * A customer's own cancellation (design §5.3, BKG-6, BKG-7, BKG-13, ADR draft D). The fee comes from the booking's own
 * policy version at `now` and must equal the fee the customer was shown (409 `FEE_CHANGED`); a refund needs the
 * settlement port (v1: 409 `REFUND_UNAVAILABLE`). A fee above 0 is a fee line, a `fee` due part for what was not
 * settled (debt that blocks online booking) and a strike on the event. A plain injectable over the caller's `tx`.
 */
@Injectable()
export class CancellationService {
  constructor(
    private readonly orders: OrdersService,
    private readonly holds: HoldExpiryService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  /** The preview for a booking that is not cancelled or expired; null for those. */
  async preview(
    tx: TenantTx,
    row: CancellationRow,
    settledMinor: number,
    now: Date,
  ): Promise<CancellationPreview | null> {
    const status = effectiveStatus(row, now)
    if (status === BookingStatus.cancelled || status === BookingStatus.expired) return null
    const policy = row.cancellationPolicy
    const fee = cancellationFeeAt({ startsAt: row.startsAt, baseMinor: baseOf(row) }, policy.tiers, now)
    const feeMinor = fee.feeMinor
    const refundMinor = fee.started ? 0 : Math.max(0, settledMinor - feeMinor)
    let reason: CancellationBlock | null = null
    if (!CANCELLABLE.includes(status)) reason = 'not_active'
    else if (fee.started) reason = 'started'
    else if (
      refundMinor > 0 &&
      !(await this.settlement.canRefund(tx, {
        orderId: row.orderId,
        bookingId: row.id,
        amountMinor: refundMinor,
        target: policy.refundTarget,
      }))
    )
      reason = 'refund_unavailable'
    const tiers = feeTiersOf(policy.tiers)
    const noShow = policy.tiers.find((tier) => tier.noShow)
    const largest = tiers[0]
    return {
      allowed: reason === null,
      reason,
      tiers: tiers.map((tier) => ({ ...tier, current: tier.beforeStartMinutes === fee.tierBeforeStartMinutes })),
      noShow: { feeKind: noShow?.feeKind ?? FeeKind.percent, feeValue: noShow?.feeValue ?? 0 },
      feeMinor,
      refundMinor,
      refundTarget: policy.refundTarget,
      becomesDebt: feeMinor - Math.min(feeMinor, settledMinor) > 0,
      freeUntil: largest ? new Date(row.startsAt.getTime() - largest.beforeStartMinutes * MINUTE_MS) : null,
      tierBeforeStartMinutes: fee.tierBeforeStartMinutes,
    }
  }

  /**
   * `POST /me/bookings/:bookingId/cancel` for the caller's own booking `row` (read with `CANCELLATION_SELECT`). The
   * version-checked update makes a concurrent cancellation, check-in or desk change lose with 409, never 404.
   *
   * The order row is locked first (review of 2c02407): cancellations of sibling courts run one after the other, so the
   * last one sees every sibling ended and closes the order, and fee due parts never race for the same `seq`.
   */
  async cancel(
    tx: TenantTx,
    row: CancellationRow,
    input: { caller: BookingCaller; expectedFeeMinor: number; timezone: string; now: Date },
  ): Promise<void> {
    const { caller, now } = input
    await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${row.orderId}::uuid FOR UPDATE`
    const settled = (await this.settlement.settledByBooking(tx, [row.id])).get(row.id) ?? 0
    const preview = await this.preview(tx, row, settled, now)
    if (preview === null || preview.reason === 'not_active')
      throw notAllowed('not_active', 'Only a confirmed booking can be cancelled online.')
    if (preview.reason === 'started') throw notAllowed('started', 'A booking that has started cannot be cancelled.')
    const { feeMinor, refundMinor } = preview
    if (feeMinor !== input.expectedFeeMinor)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.FEE_CHANGED,
        'The cancellation fee has changed since it was shown.',
        [String(feeMinor)],
      )
    const updatedBy = caller.accountId
    const { count } = await tx.booking.updateMany({
      where: { id: row.id, version: row.version, status: row.status },
      data: { status: BookingStatus.cancelled, version: { increment: 1 }, updatedBy },
    })
    if (count === 0) throw notAllowed('not_active', 'The booking changed in the meantime; it is no longer active.')
    // Only after the guarded update won: a refund is never asked for a cancellation that loses (refused → rollback).
    if (refundMinor > 0) {
      const refunded = await this.settlement.refund(tx, {
        orderId: row.orderId,
        bookingId: row.id,
        amountMinor: refundMinor,
        target: preview.refundTarget,
      })
      if (refunded === 'unsupported')
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.REFUND_UNAVAILABLE,
          'This booking was paid, and refunds are not available online yet; cancel it at the reception.',
        )
    }
    const feeDuePartId = feeMinor > 0 ? await this.addFee(tx, row, feeMinor, settled, input) : null
    await this.closeOrderIfDone(tx, row.orderId, updatedBy)
    await tx.bookingEvent.create({
      data: {
        centreId: row.centreId,
        bookingId: row.id,
        kind: BookingEventKind.status_changed,
        fromStatus: row.status,
        toStatus: BookingStatus.cancelled,
        actorKind: ActorKind.customer,
        actorAccountId: caller.accountId,
        limitStrike: feeMinor > 0,
        details: { feeMinor, refundMinor, tierBeforeStartMinutes: preview.tierBeforeStartMinutes },
      },
    })
    await tx.notificationOutbox.createMany({
      data: [
        outboxRow({
          centreId: row.centreId,
          recipientProfileId: caller.profileId,
          language: caller.language,
          kind: NotificationKind.booking_cancelled,
          dedupeIds: [row.id],
          payload: { bookingId: row.id, feeMinor },
          sendAfter: now,
        }),
      ],
      skipDuplicates: true,
    })
    await this.holds.notifyWatchers(tx, row, input.timezone, now)
    await this.settlement.bookingCancelled(tx, {
      orderId: row.orderId,
      bookingId: row.id,
      feeMinor,
      refundMinor,
      feeDuePartId,
    })
  }

  /**
   * Design §18.5: an order is `cancelled` only once every booking of it is `cancelled` or `expired` and it carries no
   * `fee` due part; a sibling court still booked, or a fee still owed, keeps it `open`.
   */
  private async closeOrderIfDone(tx: TenantTx, orderId: string, updatedBy: string): Promise<void> {
    const active = await tx.booking.count({ where: { orderId, deletedAt: null, status: { notIn: [...ENDED] } } })
    const fees = await tx.orderDuePart.count({ where: { orderId, purpose: DuePartPurpose.fee } })
    if (active === 0 && fees === 0) await this.orders.cancel(tx, orderId, updatedBy)
  }

  /** The fee line, and a `fee` due part (due now: BKG-13 debt) for what the settlement does not cover. */
  private async addFee(
    tx: TenantTx,
    row: CancellationRow,
    feeMinor: number,
    settledMinor: number,
    input: { caller: BookingCaller; now: Date },
  ): Promise<string | null> {
    const owed = feeMinor - Math.min(feeMinor, settledMinor)
    const { duePartId } = await this.orders.addFee(tx, row.orderId, {
      line: {
        kind: OrderLineKind.cancellation_fee,
        bookingId: row.id,
        addOnId: null,
        priceListId: null,
        priceRowId: null,
        customerGroupId: null,
        label: null,
        quantity: 1,
        unitPriceMinor: feeMinor,
        amountMinor: feeMinor,
        // The fee follows the booking's court time: the first price line's rate, as the seed writes it.
        vatRateBp: row.orderLines.find((line) => PRICE_LINE_KINDS.includes(line.kind))?.vatRateBp ?? 0,
      },
      part: owed > 0 ? { purpose: DuePartPurpose.fee, amountMinor: owed, dueAt: input.now } : null,
      updatedBy: input.caller.accountId,
    })
    return duePartId
  }
}

/** Σ the booking's own price lines (court time, surcharges, add-ons); fees are not part of the base. */
function baseOf(row: { orderLines: readonly { kind: OrderLineKind; amountMinor: number }[] }): number {
  return row.orderLines
    .filter((line) => PRICE_LINE_KINDS.includes(line.kind))
    .reduce((sum, line) => sum + line.amountMinor, 0)
}
