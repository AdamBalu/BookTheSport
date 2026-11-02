import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingStatus, DuePartPurpose, Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { LocalDate, localPartsOf } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { BOOKING_COVERAGE_SELECT, coverageCourtOf } from '../bookings/coverage-courts'
import { BookingSettlementService } from '../settlement/booking-settlement.service'
import { ApplyPassReqDto, PassOfferDto } from './booking-pass.dto'
import { ReceptionBookingDto } from './reception-booking.dto'
import { ReceptionBookingsService } from './reception-bookings.service'

const PASS_BOOKING_SELECT = {
  ...BOOKING_COVERAGE_SELECT,
  centreId: true,
  orderId: true,
  activityId: true,
  bookerProfileId: true,
  status: true,
  bookerProfile: { select: { anonymisedAt: true } },
} satisfies Prisma.BookingSelect

type PassBooking = Prisma.BookingGetPayload<{ select: typeof PASS_BOOKING_SELECT }>

/** A booking whose play can still be paid for: it takes place, or has been played. */
const PAYABLE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
  BookingStatus.completed,
]

/** Uses come back only while the booking still lies ahead of its end (passes design §4.2). */
const RETURNABLE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

const notApplicable = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PASS_NOT_APPLICABLE, message)

/**
 * A pass at the desk (passes design §4.2): `TakePaymentDialog` offers it per booking, a tap applies it and the booking's
 * status follows the money. An anonymised profile can't use one: the pass has no one to hold it. No online rule applies
 * (ADR-0064). Each write takes the order's lock first and answers the panel.
 */
@Injectable()
export class BookingPassService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly profiles: CustomerProfileLock,
    private readonly orders: OrdersService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly bookingSettlement: BookingSettlementService,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly tenders: ProductsTenders,
    private readonly audit: AuditService,
    private readonly panels: ReceptionBookingsService,
  ) {}

  /** `GET /reception/bookings/:bookingId/pass-options`. Nothing to offer is an empty list, never a refusal. */
  async options(bookingId: string): Promise<PassOfferDto[]> {
    const tx = this.txHost.tx
    const row = await this.read(tx, bookingId)
    if (row.bookerProfile.anonymisedAt !== null || (await this.refusal(tx, row)) !== null) return []
    const offers = await this.tenders.offers(
      tx,
      await this.contextOf(tx, row),
      [await this.courtOf(tx, row)],
      new Date(),
    )
    return offers.map((offer) => ({
      passId: offer.passId,
      name: offer.name,
      validUntil: offer.validUntil,
      usesGranted: offer.usesGranted,
      remaining: offer.remaining,
      usesNeeded: offer.usesNeeded,
      coveredMinor: offer.coveredMinor,
      remainderMinor: offer.remainderMinor,
      courts: offer.courts.map((court) => ({
        bookingId: court.key,
        uses: court.uses,
        coveredMinor: court.coveredMinor,
      })),
    }))
  }

  /** `POST /reception/bookings/:bookingId/pass`. */
  @Transactional()
  async apply(bookingId: string, body: ApplyPassReqDto): Promise<ReceptionBookingDto> {
    const tx = this.txHost.tx
    const staff = this.staff()
    const now = new Date()
    const row = await this.lock(tx, bookingId)
    const refusal = await this.refusal(tx, row)
    if (refusal !== null) throw notApplicable(refusal)
    const part = await tx.orderDuePart.findFirstOrThrow({
      where: { orderId: row.orderId, purpose: DuePartPurpose.charge, deletedAt: null },
      select: { id: true },
      orderBy: { seq: 'asc' },
    })
    const coverage = await this.tenders.apply(
      tx,
      {
        ...(await this.contextOf(tx, row)),
        passId: body.passId,
        expectedUses: body.expectedUses,
        orderId: row.orderId,
        duePartId: part.id,
        centreId: row.centreId,
        courts: [await this.courtOf(tx, row)],
      },
      { kind: ActorKind.staff, staffId: staff.staffMemberId },
      now,
    )
    await this.afterMoney(tx, row, staff, now, {
      passId: body.passId,
      action: 'applied',
      uses: coverage.usesNeeded,
    })
    return this.panels.panel(tx, bookingId, now)
  }

  /** `DELETE /reception/bookings/:bookingId/pass`: "Vrátit vstupy". What was covered is outstanding again. */
  @Transactional()
  async remove(bookingId: string): Promise<ReceptionBookingDto> {
    const tx = this.txHost.tx
    const staff = this.staff()
    const now = new Date()
    const row = await this.lock(tx, bookingId)
    if (!RETURNABLE.includes(row.status) || row.endsAt <= now) throw notApplicable('This booking has ended.')
    const returned = await this.tenders.returnUses(
      tx,
      { bookingId, centreId: row.centreId },
      { kind: ActorKind.staff, staffId: staff.staffMemberId },
      now,
    )
    if (returned === null) throw notApplicable('This booking is not on a pass.')
    await this.afterMoney(tx, row, staff, now, { ...returned, action: 'returned' })
    return this.panels.panel(tx, bookingId, now)
  }

  private read(tx: TenantTx, bookingId: string): Promise<PassBooking> {
    return tx.booking.findFirstOrThrow({ where: { id: bookingId, deletedAt: null }, select: PASS_BOOKING_SELECT })
  }

  /** The profile's shared lock and `LIVE_PROFILE`, then the order's lock, then the booking as it is now. */
  private async lock(tx: TenantTx, bookingId: string): Promise<PassBooking> {
    const { bookerProfileId, orderId } = await this.read(tx, bookingId)
    await this.profiles.share(tx, bookerProfileId)
    await this.orders.lockOrders(tx, [orderId])
    return this.read(tx, bookingId)
  }

  /** Why a pass can't go on this booking, or null. Benefit cards and a pass are never both (passes design §4.1). */
  private async refusal(tx: TenantTx, row: PassBooking): Promise<string | null> {
    if (!PAYABLE.includes(row.status)) return 'This booking cannot be paid for.'
    const use = (await this.benefitCards.usesOf(tx, [row.id])).get(row.id)
    if (use) return 'This booking is on a benefit card.'
    if ((await this.tenders.heldByBooking(tx, row.id)) !== null) return 'This booking is on a pass already.'
    return null
  }

  private async contextOf(
    tx: TenantTx,
    row: PassBooking,
  ): Promise<{ holderIds: string[]; activityId: string; date: LocalDate }> {
    return {
      holderIds: [row.bookerProfileId, ...(await mergedProfileIds(tx, row.bookerProfileId))],
      activityId: row.activityId,
      date: localPartsOf(row.startsAt, this.centre().timezone).date,
    }
  }

  private async courtOf(tx: TenantTx, row: PassBooking) {
    const settled = await this.settlement.settledByBooking(tx, [row.id])
    const court = coverageCourtOf(row, settled.get(row.id) ?? 0)
    return { ...court, key: row.id }
  }

  private async afterMoney(
    tx: TenantTx,
    row: PassBooking,
    staff: StaffAccess,
    now: Date,
    change: { passId: string; action: 'applied' | 'returned'; uses: number },
  ): Promise<void> {
    await this.bookingSettlement.syncPaid(tx, [row.id], { kind: ActorKind.staff, accountId: staff.userAccountId }, now)
    await this.audit.record(tx, {
      entityType: 'Pass',
      entityId: change.passId,
      oldValues: {},
      newValues: { action: change.action, bookingId: row.id, uses: change.uses },
      anchors: { customerProfileId: row.bookerProfileId },
    })
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A pass at the desk needs a staff actor (Access.staff).')
    return staff
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A pass at the desk needs a resolved centre.')
    return centre
  }
}
