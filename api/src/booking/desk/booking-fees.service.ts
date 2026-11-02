import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingEventKind, BookingStatus, OrderLineKind, Prisma } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CancellationService, feeChanged, notAllowed } from '../cancellation/cancellation.service'
import { endedTenders } from '../cancellation/ended-tenders'
import { NoShowBookingDto, StaffCancelDto } from './booking-fees.dto'
import { bookingChangedNow, readLockedBooking } from './booking-version'
import { ReceptionBookingDto } from './reception-booking.dto'
import { RECEPTION_BOOKING_SELECT } from './reception-booking.mapper'
import { BookingPreviews, ReceptionBookingsService } from './reception-bookings.service'
import { refundChoiceOf } from './refund-choice'

/** The panel's read of the booking plus what the cancellation core writes (`EndedRow`). */
const FEES_SELECT = { ...RECEPTION_BOOKING_SELECT, centreId: true, resourceId: true } satisfies Prisma.BookingSelect

type FeesRow = Prisma.BookingGetPayload<{ select: typeof FEES_SELECT }>

/** What a fee action works on: the transaction, its clock, the actor, the locked booking and its previews. */
interface FeeAction extends BookingPreviews {
  tx: TenantTx
  now: Date
  updatedBy: string
  row: FeesRow
}

const forbidden = (message: string) => new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, message)

/**
 * No-show and staff cancellation at the desk (reception-calendar design §2.5, §8.5; BKG-9, BKG-6, BKG-13, BKG-7,
 * RES-7). Both act on the previews the panel shows (`ReceptionBookingsService.previewsOf`, `staff-fee-preview.ts`),
 * so the shown fee is the charged fee; the client's `expectedFeeMinor` is only compared (XC-8). Each runs in the
 * request's tenant transaction with the order locked first, refuses a stale `expectedVersion` before any write and
 * answers the panel.
 */
@Injectable()
export class BookingFeesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly cancellation: CancellationService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly panels: ReceptionBookingsService,
  ) {}

  /**
   * `POST /reception/bookings/:bookingId/no-show`: a confirmed or completed booking once it has started, no upper bound.
   * The no-show tier's fee (a fee line and a `fee` part for what the settlement does not cover), a refund of the rest of
   * the settled amount (Refund permission, `body.refund`) and always a strike, even at 0 % (BKG-9). No
   * e-mail and no watch rows: the time has already been played or lost.
   */
  @Transactional()
  async noShow(bookingId: string, body: NoShowBookingDto): Promise<ReceptionBookingDto> {
    const { tx, now, updatedBy, row, settledMinor, previews } = await this.begin(bookingId, body.expectedVersion)
    const preview = previews.noShow
    if (preview.reason !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.NO_SHOW_NOT_ALLOWED,
        preview.reason === 'not_started'
          ? 'A no-show can be marked only once the booking has started.'
          : 'Only a confirmed booking can be marked as a no-show.',
        [preview.reason],
      )
    const { feeMinor, refundMinor } = preview
    if (feeMinor !== body.expectedFeeMinor) throw feeChanged(feeMinor)
    if (refundMinor > 0) assertMayRefund(this.staff())
    const refund = refundChoiceOf(refundMinor, body.refund, this.centres.modules())

    await this.cancellation.end(tx, row, BookingStatus.no_show, updatedBy, () => bookingChangedNow(tx, bookingId))
    await this.cancellation.settleUsesOnEnd(
      tx,
      row,
      feeMinor,
      { kind: ActorKind.staff, staffId: this.staff().staffMemberId },
      now,
    )
    await this.cancellation.refund(
      tx,
      row,
      refundMinor,
      refund,
      { initiator: 'staff', staffId: this.staff().staffMemberId, updatedBy },
      'This booking was paid, and refunds are not available yet.',
    )
    const feeDuePartId =
      feeMinor > 0
        ? await this.cancellation.addFee(tx, row, {
            kind: OrderLineKind.no_show_fee,
            feeMinor,
            settledMinor,
            updatedBy,
            now,
          })
        : null
    await this.cancellation.closeOrderIfDone(tx, row.orderId, updatedBy)
    await tx.bookingEvent.create({
      data: {
        centreId: row.centreId,
        bookingId: row.id,
        kind: BookingEventKind.status_changed,
        fromStatus: row.status,
        toStatus: BookingStatus.no_show,
        actorKind: ActorKind.staff,
        actorAccountId: updatedBy,
        limitStrike: true,
        details: { feeMinor, refundMinor },
      },
    })
    await this.settlement.bookingNoShow(tx, {
      orderId: row.orderId,
      bookingId: row.id,
      feeMinor,
      refundMinor,
      feeDuePartId,
    })
    await this.cancellation.refundDocuments(tx, row, refundMinor)
    return this.panels.panel(tx, bookingId, now)
  }

  /**
   * `POST /reception/bookings/:bookingId/cancel`: before the start at the tier fee of now, with a strike when a fee is
   * charged; a booking under a closure or outside shortened hours until its end, free of fee and strike (RES-7). The
   * centre admin may waive the fee (no strike, a `fee_waived` event); reception asking to is 403. The rest is the
   * customer's cancellation (`CancellationService.cancelCore`).
   */
  @Transactional()
  async cancel(bookingId: string, body: StaffCancelDto): Promise<ReceptionBookingDto> {
    const { tx, now, updatedBy, row, viewer, settledMinor, passMinor, passUses, passDead, previews } = await this.begin(
      bookingId,
      body.expectedVersion,
    )
    const preview = previews.cancel
    const waive = body.waiveFee === true
    if (waive && !viewer.centreAdmin) throw forbidden('Only the centre admin may waive a fee.')
    if (preview.reason !== null)
      throw preview.reason === 'started'
        ? notAllowed('started', 'A booking that has started cannot be cancelled; mark a no-show instead.')
        : notAllowed('not_active', 'Only a confirmed booking can be cancelled.')
    if (preview.feeMinor !== body.expectedFeeMinor) throw feeChanged(preview.feeMinor)
    const waivedFeeMinor = waive ? preview.feeMinor : 0
    const feeMinor = preview.feeMinor - waivedFeeMinor
    const { walkRefundMinor: refundMinor } = endedTenders({ settledMinor, feeMinor, passMinor, passUses, passDead })
    if (refundMinor > 0) assertMayRefund(this.staff())
    const refund = refundChoiceOf(refundMinor, body.refund, this.centres.modules())

    const booker = await tx.customerProfile.findUniqueOrThrow({
      where: { id: row.bookerProfileId },
      select: { id: true, language: true },
    })
    await this.cancellation.cancelCore(tx, row, {
      feeMinor,
      refundMinor,
      refund,
      settledMinor,
      strike: feeMinor > 0,
      tierBeforeStartMinutes: preview.tierBeforeStartMinutes,
      reason: preview.free,
      waivedFeeMinor,
      actor: { kind: ActorKind.staff, accountId: updatedBy, staffId: this.staff().staffMemberId },
      recipient: { profileId: booker.id, language: booker.language },
      timezone: this.timezone(),
      now,
      lost: () => bookingChangedNow(tx, bookingId),
    })
    return this.panels.panel(tx, bookingId, now)
  }

  /**
   * The booking (unknown, foreign or soft-deleted: 404), read again once its order is locked, so what the action
   * decides on is what it writes over; a version other than the panel's is 409 `BOOKING_CHANGED [version]` before any
   * write (design §6). Then the panel's previews of it at now.
   */
  private async begin(bookingId: string, expectedVersion: number): Promise<FeeAction> {
    const tx = this.txHost.tx
    const now = new Date()
    const updatedBy = this.staff().userAccountId
    const row = await readLockedBooking(tx, this.cancellation, bookingId, expectedVersion, (where) =>
      tx.booking.findFirstOrThrow({ where, select: FEES_SELECT }),
    )
    return { tx, now, updatedBy, row, ...(await this.panels.previewsOf(tx, row, now)) }
  }

  /** The staff member behind the action: every reception route is staff-only (Access.staff). */
  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk action needs a staff actor (Access.staff).')
    return staff
  }

  private timezone(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A reception route ran without a resolved centre.')
    return centre.timezone
  }
}
