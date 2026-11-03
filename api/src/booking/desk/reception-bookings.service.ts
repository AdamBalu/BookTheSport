import { Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingOrigin, DataAccessKind, RefundTarget } from '../../../generated/prisma'
import { PersonalDataAccessService } from '../../audit/personal-data-access.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { BenefitCardUsesService, BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum, DayClosure, InstantRange } from '../../catalogue/availability/availability.types'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { effectiveStatus, isEnded } from '../bookings/booking-status'
import { Attention, attentionOf, paymentOf } from '../calendar/attention'
import { currentCheckInMode } from '../check-in/check-in-mode'
import { CustomerBookingsReader } from '../customer-summary/customer-bookings.reader'
import { moveBlockOf } from './desk-rules'
import { ReceptionBookingDto } from './reception-booking.dto'
import {
  bookingTotalOf,
  RECEPTION_BOOKING_SELECT,
  ReceptionBookingExtra,
  ReceptionBookingMapper,
  ReceptionBookingRow,
  ReceptionPreviews,
  shortStaffName,
  STAFF_NAME_SELECT,
} from './reception-booking.mapper'
import { FeeViewer, FreeReason, noShowPreview, staffCancelPreview } from './staff-fee-preview'

/** The court's day as `attention.ts` reads it (staff audience); null when the court resolves to nothing that day. */
interface CourtDay {
  open: readonly InstantRange[]
  closures: readonly DayClosure[]
}

/** What the panel and the fee actions read of a booking now (`previewsOf`). */
export interface BookingPreviews {
  viewer: FeeViewer
  /** `SETTLEMENT.settledByBooking` of the booking. */
  settledMinor: number
  /** What a pass settled of that, and its uses (passes design §5). */
  passMinor: number
  passDead: boolean
  passUses: number
  /** The booking's benefit card use, if any. */
  use: BenefitUse | null
  day: CourtDay | null
  attention: Attention | null
  outsideHours: boolean
  previews: ReceptionPreviews
}

const overlaps = (a: InstantRange, b: InstantRange): boolean => a.startsAt < b.endsAt && a.endsAt > b.startsAt

/**
 * The booking panel (reception-calendar design §4.1, §8.3; CAL-2, BKG-8, BKG-9): one booking with its attention and
 * flags, the money from the order lines and `SETTLEMENT`, the move, no-show and cancel previews at now (the fees the
 * actions charge, `staff-fee-preview.ts`) and the history. Opening it is a personal-data view (XC-16, `booking_view`).
 */
@Injectable()
export class ReceptionBookingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly products: ProductsTenders,
    private readonly availability: AvailabilityService,
    private readonly customerBookings: CustomerBookingsReader,
    private readonly dataAccess: PersonalDataAccessService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly mapper: ReceptionBookingMapper,
  ) {}

  /** `GET /reception/bookings/:bookingId`: one snapshot, then the view is logged in the same transaction. */
  @Transactional()
  async get(bookingId: string): Promise<ReceptionBookingDto> {
    const tx = this.txHost.tx
    const panel = await this.panel(tx, bookingId, new Date())
    await this.dataAccess.recordView(tx, panel.customer.id, DataAccessKind.booking_view)
    return panel
  }

  /**
   * The panel of a booking at `now`, without logging the view: the desk create answers it for the data its creator has
   * just entered (design §8.2 step 10). A soft-deleted, unknown or foreign booking is a 404 (P2025, XC-3).
   */
  async panel(tx: TenantTx, bookingId: string, now: Date): Promise<ReceptionBookingDto> {
    const centre = this.centre()
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, deletedAt: null },
      select: RECEPTION_BOOKING_SELECT,
    })
    const { settledMinor, use, day, attention, outsideHours, previews } = await this.previewsOf(tx, row, now)
    const extra: ReceptionBookingExtra = {
      timezone: centre.timezone,
      settledMinor,
      paidInSourceMinor: await this.paidInSourceOf(tx, row),
      endedOutstandingMinor: isEnded(row, now)
        ? ((await this.settlement.outstandingByBooking(tx, [row.id])).get(row.id) ?? 0)
        : null,
      use,
      passUse: (await this.products.passUsesOf(tx, [row.id])).get(row.id) ?? null,
      owedMinor: await this.settlement.owedPastDue(tx, row.bookerProfileId, now),
      otherDebtMinor:
        (await this.settlement.otherDebtMany(tx, [{ bookingId: row.id, profileId: row.bookerProfileId }], now)).get(
          row.id,
        ) ?? 0,
      creditMinor: await this.settlement.creditBalance(tx, row.bookerProfileId),
      attention,
      closure: await this.closureOf(tx, row, day),
      outsideHours,
      previews,
      checkInMode: await currentCheckInMode(tx),
      staffNames: await this.staffNamesOf(tx, row),
      resourceNames: await this.movedFromNamesOf(tx, row),
      providerNames: await this.benefitProviderNamesOf(tx, row),
      now,
    }
    return this.mapper.mapReceptionBookingToDto(row, extra)
  }

  /** Data-migration design §7.5: a native order has no such record, so it costs no read. By Prisma: plan P17. */
  private async paidInSourceOf(
    tx: TenantTx,
    row: Pick<ReceptionBookingRow, 'origin' | 'orderId'>,
  ): Promise<number | null> {
    if (row.origin === BookingOrigin.native) return null
    const { _sum } = await tx.importedPayment.aggregate({
      where: { orderId: row.orderId },
      _sum: { amountMinor: true },
    })
    return _sum.amountMinor
  }

  /**
   * The attention, the flags and the move, no-show and cancel previews of `row` at `now` for the signed-in staff
   * member: the panel shows them and the no-show and cancel actions (T6) charge them, so the shown fee is the charged
   * fee (design §8.5).
   */
  async previewsOf(tx: TenantTx, row: ReceptionBookingRow, now: Date): Promise<BookingPreviews> {
    const viewer = this.viewer()
    const settledMinor = (await this.settlement.settledByBooking(tx, [row.id])).get(row.id) ?? 0
    const use = (await this.benefitCards.usesOf(tx, [row.id])).get(row.id) ?? null
    const day = await this.courtDayOf(tx, row, this.centre().timezone, now)
    const baseMinor = bookingTotalOf(row.orderLines)
    const { outstandingMinor } = paymentOf(baseMinor, settledMinor)
    const attention = attentionOf(row, day, outstandingMinor, use?.cardsUsed === null, now)
    // Both flags independently of the attention's precedence: a closure over a booking outside the hours shows both.
    const outsideHours = attentionOf(row, day && { open: day.open, closures: [] }, 0, false, now) === 'outside_hours'
    const free: FreeReason | null = attention === 'closure' || attention === 'outside_hours' ? attention : null
    const limit = await this.customerBookings.limitOf(tx, row.bookerProfileId, now)
    const { passMinor, passUses, passDead } = await this.products.standingOn(tx, row.id, now)
    const strikes = { limitCount: limit.count, strikes: limit.strikes }
    const fees = {
      status: effectiveStatus(row, now),
      origin: row.origin,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      baseMinor,
      tiers: row.cancellationPolicy.tiers,
      settledMinor,
      passMinor,
      passUses,
      passDead,
    }
    const noShow = noShowPreview(fees, strikes, viewer, now)
    const cancel = staffCancelPreview(fees, free, strikes, viewer, now)
    return {
      viewer,
      settledMinor,
      passMinor,
      passUses,
      passDead,
      use,
      day,
      attention,
      outsideHours,
      previews: {
        move: moveBlockOf(fees, now),
        noShow,
        cancel,
        refunds: {
          noShow: await this.settlement.refundSplit(tx, { bookingId: row.id, amountMinor: noShow.refundMinor }),
          cancel: await this.settlement.refundSplit(tx, { bookingId: row.id, amountMinor: cancel.refundMinor }),
          cancelIfWaived: await this.settlement.refundSplit(tx, {
            bookingId: row.id,
            amountMinor: cancel.refundIfWaivedMinor,
          }),
          creditAllowed: await this.creditAllowed(tx, row, Math.max(noShow.refundMinor, cancel.refundMinor)),
        },
      },
    }
  }

  /**
   * Whether a refund of the booking may go to credit (the dialogs' choice): not with Kredit off, not an anonymised
   * customer's, and never offered to a viewer who may not refund (breaker S2: the dialog offers no refund then), so a
   * panel with nothing to refund reads no further.
   */
  async creditAllowed(
    tx: TenantTx,
    row: Pick<ReceptionBookingRow, 'id' | 'orderId'>,
    refundMinor: number,
  ): Promise<boolean> {
    if (!this.centre().modules.credit || !this.viewer().mayRefund) return false
    return this.settlement.canRefund(tx, {
      orderId: row.orderId,
      bookingId: row.id,
      amountMinor: refundMinor,
      target: RefundTarget.credit,
      initiator: 'staff',
    })
  }

  /** The court's open hours and closures on the booking's local date (staff audience: no horizon, nothing hidden). */
  private async courtDayOf(
    tx: TenantTx,
    row: ReceptionBookingRow,
    timezone: string,
    now: Date,
  ): Promise<CourtDay | null> {
    const { date } = localPartsOf(row.startsAt, timezone)
    const days = await this.availability.resolve(tx, {
      from: date,
      to: date,
      resourceIds: [row.resource.id],
      audience: AvailabilityAudienceEnum.STAFF,
      now,
    })
    return days.find((day) => day.resourceId === row.resource.id) ?? null
  }

  /** The first closure over the booking, with its reason read from the closure row (the resolver carries ids only). */
  private async closureOf(
    tx: TenantTx,
    row: ReceptionBookingRow,
    day: CourtDay | null,
  ): Promise<ReceptionBookingExtra['closure']> {
    const closure = day?.closures.find((c) => overlaps(c, row))
    if (closure === undefined) return null
    const { reason } = await tx.resourceClosure.findUniqueOrThrow({
      where: { id: closure.closureId },
      select: { reason: true },
    })
    return { closureId: closure.closureId, reasonKind: closure.reasonKind, reason }
  }

  /** The staff of the history, named through their membership here (ADR-0023: null until activated). */
  private async staffNamesOf(tx: TenantTx, row: ReceptionBookingRow): Promise<Map<string, string | null>> {
    const accountIds = [
      ...new Set(
        row.events.flatMap((event) =>
          event.actorKind === ActorKind.staff && event.actorAccountId !== null ? [event.actorAccountId] : [],
        ),
      ),
    ]
    if (accountIds.length === 0) return new Map()
    const members = await tx.staffMember.findMany({
      where: { userAccountId: { in: accountIds } },
      select: { userAccountId: true, ...STAFF_NAME_SELECT },
    })
    return new Map(members.map((member) => [member.userAccountId, shortStaffName(member)]))
  }

  /** The names of the courts the booking's moves came from (`moved` details carry the id only). */
  private async movedFromNamesOf(tx: TenantTx, row: ReceptionBookingRow): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        row.events.flatMap((event) => {
          const id = (event.details as Record<string, unknown> | null)?.fromResourceId
          return typeof id === 'string' ? [id] : []
        }),
      ),
    ]
    if (ids.length === 0) return new Map()
    const resources = await tx.resource.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    return new Map(resources.map((resource) => [resource.id, resource.name]))
  }

  /** The schemes the history names: an event carries the id only, and a use undone at the desk may have left no row. */
  private async benefitProviderNamesOf(tx: TenantTx, row: ReceptionBookingRow): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        row.events.flatMap((event) => {
          const benefit = (event.details as { benefit?: { providerId?: unknown } } | null)?.benefit
          return typeof benefit?.providerId === 'string' ? [benefit.providerId] : []
        }),
      ),
    ]
    if (ids.length === 0) return new Map()
    const providers = await tx.benefitProvider.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    })
    return new Map(providers.map((provider) => [provider.id, provider.name]))
  }

  /** Every reception route is staff-only (Access.staff): the centre admin waives, the Refund permission refunds. */
  private viewer(): FeeViewer {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('The booking panel needs a staff actor (Access.staff).')
    const centreAdmin = staff.role === StaffRoleEnum.CENTRE_ADMIN
    return { centreAdmin, mayRefund: centreAdmin || staff.canRefund }
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A reception route ran without a resolved centre.')
    return centre
  }
}
