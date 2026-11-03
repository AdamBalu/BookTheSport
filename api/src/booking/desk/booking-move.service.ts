import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  NotificationKind,
  OrderLineKind,
  Prisma,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { InstantRange } from '../../catalogue/availability/availability.types'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { outboxRow } from '../../notifications/outbox'
import { Quote } from '../../pricing/engine/pricing.types'
import { PricingQuoteService } from '../../pricing/quotes/pricing-quote.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { keptDiscountOf } from '../../products/discounts/discount-inputs'
import { PassFitPlan, ProductsTenders } from '../../products/tenders/products-tenders.service'
import {
  currentPriceLines,
  linesFromQuote,
  OrderLineDraft,
  OrdersService,
  PRICE_LINE_KINDS,
  reversalOf,
  TOTAL_LINE_KINDS,
} from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { rethrowBookingOverlap, slotTaken } from '../bookings/booking-overlap'
import { effectiveStatus, ENDED_STATUSES } from '../bookings/booking-status'
import { buildCoverageCourts } from '../bookings/coverage-courts'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { CancellationService } from '../cancellation/cancellation.service'
import { MyBookingsMapper } from '../me/my-bookings.mapper'
import { BookingSettlementService } from '../settlement/booking-settlement.service'
import { MoveBookingDto, MovePreviewDto, MoveTargetDto } from './booking-move.dto'
import { bookingChangedNow, readLockedBooking } from './booking-version'
import { DeskBookingsService } from './desk-bookings.service'
import { MoveBlock, moveBlockOf } from './desk-rules'
import { ReceptionBookingDto } from './reception-booking.dto'
import { BookingMoveBlockEnum } from './reception-booking.enum'
import { bookingTotalOf, RECEPTION_BOOKING_SELECT, ReceptionBookingMapper } from './reception-booking.mapper'
import { BookingPreviews, ReceptionBookingsService } from './reception-bookings.service'
import { refundChoiceOf } from './refund-choice'

const MINUTE_MS = 60_000
const DAY_MINUTES = 1440

/** The panel's read of the booking plus what a move writes over (its place, centre and activity). */
const MOVE_SELECT = {
  ...RECEPTION_BOOKING_SELECT,
  centreId: true,
  resourceId: true,
  activityId: true,
  bookerProfile: { select: { ...RECEPTION_BOOKING_SELECT.bookerProfile.select, language: true } },
  // A move keeps a code's discount, whatever its rule's validity now (passes design §2.5).
  orderLines: {
    ...RECEPTION_BOOKING_SELECT.orderLines,
    select: {
      ...RECEPTION_BOOKING_SELECT.orderLines.select,
      discountRule: { select: { id: true, kind: true, value: true, stackable: true } },
    },
  },
} satisfies Prisma.BookingSelect

type MoveRow = Prisma.BookingGetPayload<{ select: typeof MOVE_SELECT }>

/** A current price line as `reversalOf` reverses it: every pricing reference kept (design §2.4). */
const DRAFT_LINE_SELECT = {
  kind: true,
  revision: true,
  bookingId: true,
  addOnId: true,
  priceListId: true,
  priceRowId: true,
  customerGroupId: true,
  discountRuleId: true,
  label: true,
  quantity: true,
  unitPriceMinor: true,
  amountMinor: true,
  vatRateBp: true,
} satisfies Prisma.OrderLineSelect

/** The move as decided at `now`: the target window, its quote and the money against what was settled. */
interface MovePlan extends BookingPreviews {
  row: MoveRow
  block: MoveBlock | null
  window: { resourceId: string; startsAt: Date; endsAt: Date }
  resourceName: string
  minutes: number
  quote: Quote
  fromTotalMinor: number
  refundMinor: number
  /** What is settled apart from the pass: the move re-draws the pass, and only this can go back as money. */
  settledByOthersMinor: number
  /** Null when no pass stands on the booking after the move. */
  passAfter: { uses: number; coveredMinor: number } | null
  /** Whose passes count, and the court as coverage reads it at the target. */
  passContext: PassFitPlan
  slotFree: boolean
}

const MOVE_BLOCKS: Record<MoveBlock, BookingMoveBlockEnum> = {
  held: BookingMoveBlockEnum.HELD,
  ended: BookingMoveBlockEnum.ENDED,
  not_active: BookingMoveBlockEnum.NOT_ACTIVE,
}
const MOVE_BLOCK_MESSAGES: Record<MoveBlock, string> = {
  held: 'A booking that is still held cannot be moved.',
  ended: 'A booking that has ended cannot be moved.',
  not_active: 'Only a confirmed booking can be moved.',
}

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)

/** The parts of `freed` not covered by `kept` (0, 1 or 2 ranges). */
const minus = (freed: InstantRange, kept: InstantRange): InstantRange[] => {
  if (kept.endsAt <= freed.startsAt || kept.startsAt >= freed.endsAt) return [freed]
  return [
    { startsAt: freed.startsAt, endsAt: kept.startsAt },
    { startsAt: kept.endsAt, endsAt: freed.endsAt },
  ].filter((range) => range.startsAt < range.endsAt)
}

/**
 * Moving a booking at the desk (reception-calendar design §2.4, §8.4; BKG-8, XC-7): a confirmed booking that has not
 * ended goes to another court of its activity, date, start or length, re-priced at now for its booker and add-ons. The
 * lines are append-only: the move appends the reversals of the current revision and the new quote's lines at the next
 * one, and re-plans the order's one charge part in place. The preview runs the same reads without writing, so the
 * shown difference is the recorded one.
 */
@Injectable()
export class BookingMoveService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly desk: DeskBookingsService,
    private readonly pricing: PricingQuoteService,
    private readonly orders: OrdersService,
    private readonly holds: HoldExpiryService,
    private readonly cancellation: CancellationService,
    private readonly panels: ReceptionBookingsService,
    private readonly myBookings: MyBookingsMapper,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly bookingSettlement: BookingSettlementService,
    private readonly panelMapper: ReceptionBookingMapper,
    private readonly tenders: ProductsTenders,
    private readonly audit: AuditService,
  ) {}

  /** `POST /reception/bookings/:bookingId/move-preview`: one consistent snapshot, nothing written. */
  @Transactional()
  async preview(bookingId: string, body: MoveTargetDto): Promise<MovePreviewDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const row = await tx.booking.findFirstOrThrow({ where: { id: bookingId, deletedAt: null }, select: MOVE_SELECT })
    const plan = await this.plan(tx, row, body, now)
    const { quote, fromTotalMinor, settledMinor, settledByOthersMinor, passAfter, refundMinor, window } = plan
    const { timezone } = this.centre()
    const start = localPartsOf(window.startsAt, timezone)
    const end = localPartsOf(window.endsAt, timezone)
    const revision = currentRevisionOf(row.orderLines) + 1
    return {
      allowed: plan.block === null,
      reason: plan.block === null ? null : MOVE_BLOCKS[plan.block],
      target: {
        resourceId: window.resourceId,
        resourceName: plan.resourceName,
        date: start.date,
        startMinute: start.minute,
        endMinute: end.date === start.date ? end.minute : end.minute + DAY_MINUTES,
        minutes: plan.minutes,
      },
      fromTotalMinor,
      toTotalMinor: quote.totalMinor,
      differenceMinor: quote.totalMinor - fromTotalMinor,
      settledMinor,
      outstandingAfterMinor: Math.max(0, quote.totalMinor - settledByOthersMinor - (passAfter?.coveredMinor ?? 0)),
      passAfterMove: passAfter === null ? null : { uses: passAfter.uses },
      refundMinor,
      refundSplit: await this.settlement.refundSplit(tx, { bookingId: row.id, amountMinor: refundMinor }),
      refundTarget: this.panelMapper.mapRefundTarget(row.cancellationPolicy.refundTarget),
      refundCreditAllowed: await this.panels.creditAllowed(tx, row, refundMinor),
      refundAllowed: plan.viewer.mayRefund,
      lines: this.myBookings.mapLines({
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        pricingTrace: quote.trace as unknown as Prisma.JsonValue,
        resource: { id: window.resourceId },
        orderLines: linesFromQuote(quote, row.id).map((line) => ({ ...line, revision })),
      }),
      fingerprint: quote.fingerprint,
      slotFree: plan.slotFree,
    }
  }

  /**
   * `POST /reception/bookings/:bookingId/move` (design §8.4). Every check runs before any write: 404, then (order
   * locked, booking read again) `BOOKING_CHANGED [version]`, `BOOKING_NOT_MOVABLE [reason]`, the target's rules,
   * `SLOT_TAKEN`, `PRICE_CHANGED`, a refund without the Refund permission (403) or its reason (400). The version-guarded update then
   * wins (or loses with `BOOKING_CHANGED`, or with `SLOT_TAKEN` on the XC-7 exclusion), the revision and the charge are
   * written, and only then is `SETTLEMENT.refund` asked (409 `REFUND_UNAVAILABLE`, rolled back, if it cannot serve it).
   */
  @Transactional()
  async move(bookingId: string, body: MoveBookingDto): Promise<ReceptionBookingDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const updatedBy = this.staff().userAccountId
    const row = await readLockedBooking(tx, this.cancellation, bookingId, body.expectedVersion, (where) =>
      tx.booking.findFirstOrThrow({ where, select: MOVE_SELECT }),
    )
    const block = moveBlockOf({ ...row, status: effectiveStatus(row, now) }, now)
    if (block !== null)
      throw conflict(ErrorCodeEnum.BOOKING_NOT_MOVABLE, MOVE_BLOCK_MESSAGES[block], [MOVE_BLOCKS[block]])
    const plan = await this.plan(tx, row, body, now, true)
    const { window, quote, fromTotalMinor, refundMinor } = plan
    if (!plan.slotFree) throw slotTaken([window.resourceId])
    if (quote.fingerprint !== body.expectedFingerprint)
      throw conflict(ErrorCodeEnum.PRICE_CHANGED, 'The price has changed since it was shown.', [
        String(quote.totalMinor),
        quote.fingerprint,
      ])
    if (refundMinor > 0) assertMayRefund(this.staff())
    const refund = refundChoiceOf(refundMinor, body.refund, this.centre().modules)

    const { count } = await tx.booking
      .updateMany({
        where: { id: row.id, version: row.version, status: row.status },
        data: {
          resourceId: window.resourceId,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
          updatedBy,
        },
      })
      .catch((err: unknown) => rethrowBookingOverlap(err, [window.resourceId]))
    if (count === 0) throw await bookingChangedNow(tx, row.id)

    const revision = await this.appendRevision(tx, row, quote, updatedBy)
    const { duePartId } = await this.orders.replanCharge(tx, row.orderId, {
      amountMinor: await this.orderTotalOf(tx, row.orderId),
      dueAt: await this.lastEndOf(tx, row.orderId),
      updatedBy,
    })
    await this.cancellation.refund(
      tx,
      row,
      refundMinor,
      refund,
      { initiator: 'staff', staffId: this.staff().staffMemberId, updatedBy },
      'This booking was paid, and refunds are not available yet.',
    )
    const cards = await this.benefitCards.bookingMoved(tx, { bookingId: row.id, minutes: plan.minutes, updatedBy })
    await this.settlement.bookingMoved(tx, {
      orderId: row.orderId,
      bookingId: row.id,
      fromTotalMinor,
      toTotalMinor: quote.totalMinor,
      chargeDuePartId: duePartId,
    })
    const passUses = await this.reapplyPass(tx, plan, duePartId, updatedBy, now)
    await tx.bookingEvent.create({
      data: {
        centreId: row.centreId,
        bookingId: row.id,
        kind: BookingEventKind.moved,
        actorKind: ActorKind.staff,
        actorAccountId: updatedBy,
        details: {
          fromResourceId: row.resourceId,
          fromStartsAt: row.startsAt.toISOString(),
          fromEndsAt: row.endsAt.toISOString(),
          fromTotalMinor,
          toTotalMinor: quote.totalMinor,
          revision,
          ...(cards === null
            ? {}
            : {
                benefit: {
                  providerId: cards.providerId,
                  fromCards: cards.from,
                  toCards: cards.to,
                  minutes: plan.minutes,
                },
              }),
        },
      },
    })
    await tx.notificationOutbox.createMany({
      data: [
        outboxRow({
          centreId: row.centreId,
          recipientProfileId: row.bookerProfileId,
          language: row.bookerProfile.language,
          kind: NotificationKind.booking_moved,
          dedupeIds: [row.id, String(revision)],
          payload: { bookingId: row.id, revision, ...passUses },
          sendAfter: now,
        }),
      ],
      skipDuplicates: true,
    })
    await this.notifyFreed(tx, row, window, now)
    await this.bookingSettlement.syncPaid(tx, [row.id], { kind: ActorKind.staff, accountId: updatedBy }, now)
    await this.cancellation.refundDocuments(tx, row, refundMinor)
    return this.panels.panel(tx, row.id, now)
  }

  /**
   * The reads the preview and the move share: the panel's previews (movability, viewer, settled), the target's desk
   * rules (`DeskBookingsService.assertBookable`, with the booking's activity), stale holds expired on the target when
   * `write`, the overlap without the booking itself, and the quote for the booker with the current add-ons at now.
   */
  private async plan(tx: TenantTx, row: MoveRow, body: MoveTargetDto, now: Date, write = false): Promise<MovePlan> {
    const previews = await this.panels.previewsOf(tx, row, now)
    const settledByOthersMinor = previews.settledMinor - previews.passMinor
    const minutes = body.minutes ?? (row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS
    const startsAt = new Date(body.startsAt)
    const window = {
      resourceId: body.resourceId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + minutes * MINUTE_MS),
    }
    await this.desk.assertBookable({ activityId: row.activityId, resourceId: body.resourceId, minutes }, window, now)
    const { name: resourceName } = await tx.resource.findUniqueOrThrow({
      where: { id: body.resourceId },
      select: { name: true },
    })
    if (write) await this.holds.expireStale(tx, window, now)
    const slotFree = !(await this.desk.isTaken(tx, window, now, row.id))
    const { quote } = await this.pricing.quote(
      {
        activityId: row.activityId,
        resourceId: body.resourceId,
        startsAt,
        minutes,
        addOns: currentPriceLines(row.orderLines).flatMap((line) =>
          line.kind === OrderLineKind.add_on && line.addOnId !== null
            ? [{ addOnId: line.addOnId, quantity: line.quantity }]
            : [],
        ),
        customerProfileId: row.bookerProfileId,
        onlineOnly: false,
        discount: keptDiscountOf(currentPriceLines(row.orderLines)),
      },
      now,
    )
    const [priced] = buildCoverageCourts([{ bookingId: row.id, resourceId: body.resourceId, minutes, quote }])
    if (priced === undefined) throw new Error('One court is one coverage court.')
    const passContext = {
      holderIds: [row.bookerProfileId, ...(await mergedProfileIds(tx, row.bookerProfileId))],
      activityId: row.activityId,
      date: localPartsOf(startsAt, this.centre().timezone).date,
      court: { ...priced, key: row.id, settledByOthersMinor },
    }
    return {
      ...previews,
      row,
      block: previews.previews.move,
      window,
      resourceName,
      minutes,
      quote,
      fromTotalMinor: bookingTotalOf(row.orderLines),
      refundMinor: Math.max(0, settledByOthersMinor - quote.totalMinor),
      settledByOthersMinor,
      passAfter: await this.tenders.usesAfterMove(tx, { ...passContext, bookingId: row.id }, now),
      passContext,
      slotFree,
    }
  }

  /**
   * After the delta is posted (passes design §5): the pass drawn again at the target. What no longer fits reopens the
   * play, due as a pay-later court's is, since the customer did not owe it a moment ago. Answers the uses for the mail.
   */
  private async reapplyPass(
    tx: TenantTx,
    plan: MovePlan,
    duePartId: string,
    updatedBy: string,
    now: Date,
  ): Promise<{ passUsesReturned?: number }> {
    const { row } = plan
    const moved = await this.tenders.reapply(
      tx,
      { ...plan.passContext, bookingId: row.id, orderId: row.orderId, duePartId, centreId: row.centreId },
      { kind: ActorKind.staff, staffId: this.staff().staffMemberId },
      now,
    )
    if (moved === null) return {}
    await this.audit.record(tx, {
      entityType: 'Pass',
      entityId: moved.passId,
      oldValues: {},
      newValues: { action: 'moved', bookingId: row.id, returnedUses: moved.returnedUses, drawnUses: moved.drawnUses },
      anchors: { customerProfileId: row.bookerProfileId },
    })
    if (moved.drawnUses > 0) return {}
    await this.orders.replanCharge(tx, row.orderId, {
      amountMinor: await this.orderTotalOf(tx, row.orderId),
      dueAt: await this.lastEndOf(tx, row.orderId),
      updatedBy,
    })
    return { passUsesReturned: moved.returnedUses }
  }

  /** The reversals of the current revision and the quote's lines at the next one (`OrdersService.appendRevision`). */
  private async appendRevision(tx: TenantTx, row: MoveRow, quote: Quote, updatedBy: string): Promise<number> {
    const priced = await tx.orderLine.findMany({
      where: { bookingId: row.id, kind: { in: [...PRICE_LINE_KINDS] } },
      select: DRAFT_LINE_SELECT,
      orderBy: { id: 'asc' },
    })
    const current = currentPriceLines(priced)
    const revision = currentRevisionOf(priced) + 1
    await this.orders.appendRevision(tx, row.orderId, {
      bookingId: row.id,
      revision,
      reversals: current.map(({ revision: _revision, ...line }): OrderLineDraft => reversalOf(line)),
      lines: linesFromQuote(quote, row.id),
      updatedBy,
    })
    return revision
  }

  /**
   * The charge part covers the order's live courts: Σ their total lines. A sibling that has ended (cancelled, no-show)
   * no longer counts; its lines stay, and what it still owes is its fee part (plan notes, T5's open question).
   */
  private async orderTotalOf(tx: TenantTx, orderId: string): Promise<number> {
    const { _sum } = await tx.orderLine.aggregate({
      where: {
        orderId,
        kind: { in: [...TOTAL_LINE_KINDS] },
        // Imported history carries no money, so its source amount is no part of the charge (data migration design §7.1).
        booking: {
          deletedAt: null,
          status: { notIn: [...ENDED_STATUSES] },
          origin: { not: BookingOrigin.imported_history },
        },
      },
      _sum: { amountMinor: true },
    })
    return _sum.amountMinor ?? 0
  }

  /** Pay later is due at the last end of the order's live courts, as online (customer-booking design §18.3). */
  private async lastEndOf(tx: TenantTx, orderId: string): Promise<Date> {
    const { _max } = await tx.booking.aggregate({
      where: { orderId, deletedAt: null, status: { notIn: [...ENDED_STATUSES] } },
      _max: { endsAt: true },
    })
    if (_max.endsAt === null) throw new Error(`Order ${orderId} of a moved booking has no booking.`)
    return _max.endsAt
  }

  /**
   * BKG-16: the watchers of the time the move freed, the old window minus the new one on the same court, as a
   * cancellation tells them (`HoldExpiryService.notifyWatchers`, one row per watch, booking and version). Time already over is
   * not offered.
   */
  private async notifyFreed(tx: TenantTx, row: MoveRow, target: MovePlan['window'], now: Date): Promise<void> {
    const old = { startsAt: row.startsAt, endsAt: row.endsAt }
    const freed = target.resourceId === row.resourceId ? minus(old, target) : [old]
    for (const range of freed.filter((part) => part.endsAt > now))
      await this.holds.notifyWatchers(
        tx,
        {
          id: row.id,
          centreId: row.centreId,
          bookerProfileId: row.bookerProfileId,
          resourceId: row.resourceId,
          version: row.version,
          ...range,
        },
        this.centre().timezone,
        now,
      )
  }

  /** The staff member behind the move: every reception route is staff-only (Access.staff). */
  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk move needs a staff actor (Access.staff).')
    return staff
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A reception route ran without a resolved centre.')
    return centre
  }
}

/** The booking's current price revision: the highest of its price lines (0 at confirmation). */
const currentRevisionOf = (lines: readonly { kind: OrderLineKind; revision: number }[]): number =>
  Math.max(0, ...lines.filter((line) => PRICE_LINE_KINDS.includes(line.kind)).map((line) => line.revision))
