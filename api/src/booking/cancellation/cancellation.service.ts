import { HttpStatus, Inject, Injectable } from '@nestjs/common'

import {
  ActorKind,
  BookingEventKind,
  BookingStatus,
  DuePartPurpose,
  FeeKind,
  Language,
  NotificationKind,
  OrderLineKind,
  Prisma,
  RefundReason,
  RefundTarget,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { outboxRow } from '../../notifications/outbox'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { CreditService } from '../../sales/credit/credit.service'
import { OrdersService, PRICE_LINE_KINDS, TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import {
  RefundChoice,
  RefundRequest,
  RefundSplit,
  SETTLEMENT,
  Settlement,
  TenantTx,
} from '../../sales/settlement/settlement.port'
import { effectiveStatus } from '../bookings/booking-status'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { BookingCaller } from '../me/booking-caller.service'
import { cancellationFeeAt, FeeTier, feeTiersOf } from './cancellation-fee'
import { endedTenders } from './ended-tenders'

/** Only a confirmed booking is cancelled by its customer online (design §5.3). */
const CANCELLABLE: readonly BookingStatus[] = [BookingStatus.confirmed_unpaid, BookingStatus.confirmed_paid]
const MINUTE_MS = 60_000
/** The stored statuses of a booking that no longer takes place (an order's last one closes it; `endedOrderWhere`). */
const ENDED: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired, BookingStatus.no_show]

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
  /** `endedTenders`' walk: the money that goes back, never a pass's value. */
  refundMinor: number
  refundSplit: RefundSplit
  passUsesReturned: number
  passUsesKept: number
  refundTarget: RefundTarget
  becomesDebt: boolean
  freeUntil: Date | null
  /** The applicable tier's threshold, for the event's details; null when free. */
  tierBeforeStartMinutes: number | null
}

/** What a cancellation core writes and frees of the booking it ends. */
type EndedRow = Pick<
  CancellationRow,
  'id' | 'centreId' | 'orderId' | 'bookerProfileId' | 'resourceId' | 'status' | 'startsAt' | 'endsAt' | 'version'
> & { orderLines: readonly { kind: OrderLineKind; vatRateBp: number }[] }

/** What the customer's or the staff's own checks decided (reception-calendar design §2.5). */
export interface CancelCoreInput {
  feeMinor: number
  /** `endedTenders`' walk: the only figure `refund` receives. */
  refundMinor: number
  /** Where the refund goes and why; null when nothing goes back. */
  refund: RefundChoice | null
  /** `SETTLEMENT.settledByBooking` of the booking: what covers the fee before it becomes debt. */
  settledMinor: number
  /** BKG-7: whether the cancellation counts towards the late-cancel limit. */
  strike: boolean
  tierBeforeStartMinutes: number | null
  /** Why a staff cancellation was free (RES-7, design §2.6); null otherwise. */
  reason: 'closure' | 'outside_hours' | null
  /** The fee the centre admin waived (a `fee_waived` event when above 0). */
  waivedFeeMinor: number
  actor: { kind: typeof ActorKind.customer | typeof ActorKind.staff; accountId: string; staffId: string | null }
  /** The booker, told by the `booking_cancelled` row. */
  recipient: { profileId: string; language: Language }
  timezone: string
  now: Date
  /** The error when the version-guarded update loses to a concurrent change. */
  lost: () => Promise<Error>
}

/** 409 `CANCELLATION_NOT_ALLOWED [reason]`, the customer's (`CancellationBlock`) and the staff's reasons alike. */
export const notAllowed = (reason: string, message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CANCELLATION_NOT_ALLOWED, message, [reason])

/** 409 `FEE_CHANGED [feeMinor]`: the fee now differs from the one the caller was shown. */
export const feeChanged = (feeMinor: number) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.FEE_CHANGED,
    'The cancellation fee has changed since it was shown.',
    [String(feeMinor)],
  )

/** A refund the settlement cannot make: online the customer is sent to the desk, where cash can change hands. */
const refundRefusal = (actor: CancelCoreInput['actor']['kind']): string =>
  actor === ActorKind.customer
    ? 'This booking was paid, and refunds are not available online yet; cancel it at the reception.'
    : 'This booking was paid, and refunds are not available yet.'

/**
 * A customer's own cancellation (design §5.3, BKG-6, BKG-7, BKG-13, ADR draft D). The fee comes from the booking's own
 * policy version at `now` and must equal the fee the customer was shown (409 `FEE_CHANGED`); a refund goes through the
 * settlement port (409 `REFUND_UNAVAILABLE` for money a web page cannot hand back). A fee above 0 is a fee line, a `fee` due part for what was not
 * settled (debt that blocks online booking) and a strike on the event. A plain injectable over the caller's `tx`.
 */
@Injectable()
export class CancellationService {
  constructor(
    private readonly orders: OrdersService,
    private readonly holds: HoldExpiryService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly tenders: ProductsTenders,
    private readonly audit: AuditService,
    private readonly credit: CreditService,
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
    const ended = endedTenders({ settledMinor, feeMinor, ...(await this.tenders.standingOn(tx, row.id, now)) })
    const refundMinor = fee.started ? 0 : ended.walkRefundMinor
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
        initiator: 'customer',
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
      refundSplit: await this.settlement.refundSplit(tx, { bookingId: row.id, amountMinor: refundMinor }),
      passUsesReturned: fee.started ? 0 : ended.passUsesReturned,
      passUsesKept: fee.started ? 0 : ended.passUsesKept,
      refundTarget: policy.refundTarget,
      becomesDebt: feeMinor - Math.min(feeMinor, settledMinor) > 0,
      freeUntil: largest ? new Date(row.startsAt.getTime() - largest.beforeStartMinutes * MINUTE_MS) : null,
      tierBeforeStartMinutes: fee.tierBeforeStartMinutes,
    }
  }

  /**
   * `POST /me/bookings/:bookingId/cancel` for the caller's own booking `row` (read with `CANCELLATION_SELECT`). The
   * version-checked update makes a concurrent cancellation, check-in or desk change lose with 409, never 404.
   */
  async cancel(
    tx: TenantTx,
    row: CancellationRow,
    input: { caller: BookingCaller; expectedFeeMinor: number; timezone: string; now: Date },
  ): Promise<void> {
    const { caller, now } = input
    await this.lockOrder(tx, row.orderId)
    const settled = (await this.settlement.settledByBooking(tx, [row.id])).get(row.id) ?? 0
    const preview = await this.preview(tx, row, settled, now)
    if (preview === null || preview.reason === 'not_active')
      throw notAllowed('not_active', 'Only a confirmed booking can be cancelled online.')
    if (preview.reason === 'started') throw notAllowed('started', 'A booking that has started cannot be cancelled.')
    const { feeMinor, refundMinor } = preview
    if (feeMinor !== input.expectedFeeMinor) throw feeChanged(feeMinor)
    await this.cancelCore(tx, row, {
      feeMinor,
      refundMinor,
      refund: { target: preview.refundTarget, reason: RefundReason.customer_cancelled, note: null },
      settledMinor: settled,
      strike: feeMinor > 0,
      tierBeforeStartMinutes: preview.tierBeforeStartMinutes,
      reason: null,
      waivedFeeMinor: 0,
      actor: { kind: ActorKind.customer, accountId: caller.accountId, staffId: null },
      recipient: { profileId: caller.profileId, language: caller.language },
      timezone: input.timezone,
      now,
      lost: () =>
        Promise.resolve(notAllowed('not_active', 'The booking changed in the meantime; it is no longer active.')),
    })
  }

  /**
   * The one cancellation core (reception-calendar design §2.5): the customer's and the staff's cancellation both end
   * here after their own checks, so the guarded update, the refund, the fee line and part, the order's close, the
   * events, the `booking_cancelled` row, the watch rows and `SETTLEMENT.bookingCancelled` are written in one place. The
   * caller has locked the order (`lockOrder`) before reading what it decided on.
   */
  async cancelCore(tx: TenantTx, row: EndedRow, input: CancelCoreInput): Promise<void> {
    const { feeMinor, refundMinor, now } = input
    const updatedBy = input.actor.accountId
    await this.end(tx, row, BookingStatus.cancelled, updatedBy, input.lost)
    const passUses = await this.settleUsesOnEnd(tx, row, feeMinor, input.actor, now)
    await this.refund(
      tx,
      row,
      refundMinor,
      input.refund,
      {
        initiator: input.actor.kind === ActorKind.customer ? 'customer' : 'staff',
        staffId: input.actor.staffId,
        updatedBy,
      },
      refundRefusal(input.actor.kind),
    )
    const feeDuePartId =
      feeMinor > 0
        ? await this.addFee(tx, row, {
            kind: OrderLineKind.cancellation_fee,
            feeMinor,
            settledMinor: input.settledMinor,
            updatedBy,
            now,
          })
        : null
    await this.closeOrderIfDone(tx, row.orderId, updatedBy)
    const actor = { centreId: row.centreId, bookingId: row.id, actorKind: input.actor.kind, actorAccountId: updatedBy }
    await tx.bookingEvent.create({
      data: {
        ...actor,
        kind: BookingEventKind.status_changed,
        fromStatus: row.status,
        toStatus: BookingStatus.cancelled,
        limitStrike: input.strike,
        details: {
          feeMinor,
          refundMinor,
          tierBeforeStartMinutes: input.tierBeforeStartMinutes,
          ...(input.reason === null ? {} : { reason: input.reason }),
        },
      },
    })
    if (input.waivedFeeMinor > 0)
      await tx.bookingEvent.create({
        data: { ...actor, kind: BookingEventKind.fee_waived, details: { waivedFeeMinor: input.waivedFeeMinor } },
      })
    await tx.notificationOutbox.createMany({
      data: [
        outboxRow({
          centreId: row.centreId,
          recipientProfileId: input.recipient.profileId,
          language: input.recipient.language,
          kind: NotificationKind.booking_cancelled,
          dedupeIds: [row.id],
          payload: { bookingId: row.id, feeMinor, ...passUses },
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
    await this.refundDocuments(tx, row, refundMinor)
  }

  /**
   * The order row is locked first (review of 2c02407): cancellations and no-shows of sibling courts run one after the
   * other, so the last one sees every sibling ended and closes the order, and fee due parts never race for the same
   * `seq`.
   */
  async lockOrder(tx: TenantTx, orderId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM sales_order WHERE id = ${orderId}::uuid FOR UPDATE`
  }

  /**
   * The version-guarded end of a booking (`cancelled`, `no_show`): a concurrent change makes it lose with the caller's
   * `lost` error, never the global 404.
   */
  async end(
    tx: TenantTx,
    row: Pick<EndedRow, 'id' | 'version' | 'status'>,
    status: BookingStatus,
    updatedBy: string,
    lost: () => Promise<Error>,
  ): Promise<void> {
    const { count } = await tx.booking.updateMany({
      where: { id: row.id, version: row.version, status: row.status },
      data: { status, version: { increment: 1 }, updatedBy },
    })
    if (count === 0) throw await lost()
  }

  /**
   * The uses rule on an ended booking (passes design §5), before any refund: fee 0, the settlement is reversed from its
   * own entries and the uses come back; a fee, or a pass voided or expired, they stay. It answers the figures for the
   * booking's mail, nothing with no pass. Staff's return is an audit entry; a customer's is not, as there is no staff actor.
   */
  async settleUsesOnEnd(
    tx: TenantTx,
    row: Pick<EndedRow, 'id' | 'centreId' | 'bookerProfileId'>,
    feeMinor: number,
    actor: { kind: ActorKind; staffId: string | null },
    now: Date,
  ): Promise<{ passUsesReturned?: number; passUsesKept?: number }> {
    const held = await this.tenders.heldByBooking(tx, row.id)
    if (held === null) return {}
    if (feeMinor > 0) return { passUsesKept: held.uses }
    // Credit before the pass, as every path that takes both: the refund after this may land on credit.
    await this.credit.lock(tx, row.bookerProfileId)
    const returned = await this.tenders.returnUnlessDead(
      tx,
      { bookingId: row.id, centreId: row.centreId },
      { kind: actor.kind, staffId: actor.staffId },
      now,
    )
    if (returned === null) return { passUsesKept: held.uses }
    if (actor.kind === ActorKind.staff)
      await this.audit.record(tx, {
        entityType: 'Pass',
        entityId: returned.passId,
        oldValues: {},
        newValues: { action: 'returned', bookingId: row.id, uses: returned.uses },
        anchors: { customerProfileId: row.bookerProfileId },
      })
    return { passUsesReturned: returned.uses }
  }

  /**
   * Only after the guarded update won: a refund is never asked for an end that loses (refused → rollback). What the
   * settlement cannot serve is 409 `REFUND_UNAVAILABLE` with `message`.
   */
  async refund(
    tx: TenantTx,
    row: Pick<EndedRow, 'id' | 'orderId'>,
    amountMinor: number,
    choice: RefundChoice | null,
    who: Pick<RefundRequest, 'initiator' | 'staffId' | 'updatedBy'>,
    message: string,
  ): Promise<void> {
    if (amountMinor <= 0) return
    if (choice === null) throw new Error('A refund above 0 says where it goes.')
    const refunded = await this.settlement.refund(tx, {
      orderId: row.orderId,
      bookingId: row.id,
      amountMinor,
      ...choice,
      ...who,
    })
    if (refunded === 'unsupported')
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.REFUND_UNAVAILABLE, message)
  }

  /** Call last: a credit note takes its number, whose row stays locked until commit (payments design §6). */
  async refundDocuments(tx: TenantTx, row: Pick<EndedRow, 'id' | 'orderId'>, refundMinor: number): Promise<void> {
    if (refundMinor > 0) await this.settlement.issueRefundDocuments(tx, { orderId: row.orderId, bookingId: row.id })
  }

  /**
   * Design §18.5: an order is `cancelled` only once every booking of it has ended (`cancelled`, `expired`, `no_show`)
   * and it carries no `fee` due part; a sibling court still booked, or a fee still owed, keeps it `open`.
   */
  async closeOrderIfDone(tx: TenantTx, orderId: string, updatedBy: string): Promise<void> {
    const active = await tx.booking.count({ where: { orderId, deletedAt: null, status: { notIn: [...ENDED] } } })
    const fees = await tx.orderDuePart.count({ where: { orderId, purpose: DuePartPurpose.fee } })
    if (active === 0 && fees === 0) await this.orders.cancel(tx, orderId, updatedBy)
  }

  /** The fee line, and a `fee` due part (due now: BKG-13 debt) for what the settlement does not cover. */
  async addFee(
    tx: TenantTx,
    row: Pick<EndedRow, 'id' | 'orderId' | 'orderLines'>,
    fee: {
      kind: typeof OrderLineKind.cancellation_fee | typeof OrderLineKind.no_show_fee
      feeMinor: number
      settledMinor: number
      updatedBy: string
      now: Date
    },
  ): Promise<string | null> {
    const { feeMinor } = fee
    const owed = feeMinor - Math.min(feeMinor, fee.settledMinor)
    const { duePartId } = await this.orders.addFee(tx, row.orderId, {
      line: {
        kind: fee.kind,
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
      part: owed > 0 ? { purpose: DuePartPurpose.fee, amountMinor: owed, dueAt: fee.now } : null,
      updatedBy: fee.updatedBy,
    })
    return duePartId
  }
}

/**
 * The fee base (architect's call 10): the booking's total, Σ its price lines of every revision and their reversals
 * (reception-calendar design §7.2); fees are not part of it.
 */
function baseOf(row: { orderLines: readonly { kind: OrderLineKind; amountMinor: number }[] }): number {
  return row.orderLines
    .filter((line) => TOTAL_LINE_KINDS.includes(line.kind))
    .reduce((sum, line) => sum + line.amountMinor, 0)
}
