import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { randomBytes } from 'node:crypto'

import {
  ActorKind,
  BookingEventKind,
  BookingOrigin,
  BookingSource,
  BookingStatus,
  DuePartPurpose,
  NotificationKind,
  PersonRelation,
  Prisma,
} from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum } from '../../catalogue/availability/availability.types'
import { LocalDate, localPartsOf } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { WalkInService } from '../../customer/walk-in.service'
import { outboxRow } from '../../notifications/outbox'
import { PricingQuoteService } from '../../pricing/quotes/pricing-quote.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { linesFromQuote, OrderLineDraft, OrdersService } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CourtAddOnsReqDto } from '../availability/booking-availability.dto'
import { rethrowBookingOverlap, slotTaken } from '../bookings/booking-overlap'
import { INACTIVE_STATUSES } from '../bookings/booking-status'
import { shareCatalogueRows } from '../bookings/catalogue-row-locks'
import { HoldExpiryService } from '../bookings/hold-expiry.service'
import { payLaterReason, PayLaterReasonEnum, validMembershipsOn } from '../bookings/pay-later'
import { CreateDeskBookingDto, DeskPayLaterDto, DeskPayLaterQuery } from './desk-bookings.dto'
import { DeskPaymentEnum } from './desk-bookings.enum'
import { deskMinutes, isOnSlotGrid, startsInTime } from './desk-rules'
import { ReceptionBookingDto } from './reception-booking.dto'
import { ReceptionBookingsService } from './reception-bookings.service'

const MINUTE_MS = 60_000

/** What a desk booking reads of its booker: the e-mail language and the self person (the one participant). */
const BOOKER_SELECT = {
  id: true,
  language: true,
  people: { where: { relation: PersonRelation.self }, select: { id: true }, take: 1 },
} satisfies Prisma.CustomerProfileSelect

/** Pay later at the desk: the reason (null: not allowed) and the group that allows it. */
interface DeskPayLater {
  reason: PayLaterReasonEnum | null
  groupName: string | null
}

const conflict = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)
const invalidLength = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_BOOKING_LENGTHS, message)

/** The courts of a create: `courts`, or the single form's court (the DTO sends exactly one form). */
const courtsOf = (body: CreateDeskBookingDto): CourtAddOnsReqDto[] => {
  if (body.courts) return body.courts
  if (body.resourceId === undefined || body.addOns === undefined)
    throw new Error('A desk booking without courts has a resourceId and addOns (CreateDeskBookingDto).')
  return [{ resourceId: body.resourceId, addOns: body.addOns }]
}

/**
 * Desk bookings (reception-calendar design §2.3, §8.2; CAL-3, BKG-8, AUTH-5): reception books one court, or several at
 * one start and length (G-R12: one order, one booking per court), for a found customer or a walk-in, at the desk price,
 * confirmed at once (`confirmed_unpaid`, no hold: the staff member is present). The online eligibility, the court limit
 * and the staff block never stop a desk booking (architect's call 5); the dialog shows them as warnings. Everything
 * runs in the request's tenant transaction, so a walk-in profile and its bookings are written together or not at all;
 * the XC-7 exclusion is the overlap guarantee.
 */
@Injectable()
export class DeskBookingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
    private readonly pricing: PricingQuoteService,
    private readonly orders: OrdersService,
    private readonly holds: HoldExpiryService,
    private readonly locks: CustomerProfileLock,
    private readonly walkIns: WalkInService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly panels: ReceptionBookingsService,
  ) {}

  /** `GET /reception/bookings/pay-later` (BKG-5): what the dialog offers for this customer, activity and date. */
  async payLater(query: DeskPayLaterQuery): Promise<DeskPayLaterDto> {
    const tx = this.txHost.tx
    await tx.activity.findUniqueOrThrow({ where: { id: query.activityId }, select: { id: true } })
    const profileId = query.customerProfileId ?? null
    if (profileId !== null)
      await tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { id: true } })
    const { reason, groupName } = await this.payLaterOf(tx, profileId, query.activityId, query.date, new Date())
    return { allowed: reason !== null, reason, groupName }
  }

  /** `POST /reception/bookings` (design §8.2 steps 1–10). */
  @Transactional()
  async create(body: CreateDeskBookingDto): Promise<ReceptionBookingDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const centre = this.centre()
    const staff = this.staff()
    // (2) The customer: the share lock before the first read (customers §6.1), or a walk-in written in this transaction.
    const profileId =
      body.customerProfileId === undefined
        ? (await this.walkIns.create(this.walkInOf(body))).id
        : (await this.locks.share(tx, body.customerProfileId)).id
    const booker = await tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: BOOKER_SELECT })
    const self = booker.people[0]
    if (!self) throw conflict(ErrorCodeEnum.PROFILE_NOT_FOUND, 'This customer has no person to book for yet.')

    // (3)–(4) Every court, the length, the grid and the staff-bookable time.
    const startsAt = new Date(body.startsAt)
    const endsAt = new Date(startsAt.getTime() + body.minutes * MINUTE_MS)
    const courts = courtsOf(body)
    const windows = courts.map(({ resourceId }) => ({ resourceId, startsAt, endsAt }))
    for (const window of windows)
      await this.assertBookable({ ...window, activityId: body.activityId, minutes: body.minutes }, window, now)
    const { date } = localPartsOf(startsAt, centre.timezone)
    // (5) Pay later only where BKG-5 allows it; at the desk always (design §1.1).
    const payLater = body.payment === DeskPaymentEnum.PAY_LATER
    const walkIn = body.customerProfileId === undefined
    if (payLater && (await this.payLaterOf(tx, walkIn ? null : profileId, body.activityId, date, now)).reason === null)
      throw conflict(ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, 'This payment method is not available for this booking.')
    // (6)–(7) Stale holds free their time first (the database still counts them); the pre-check is a courtesy.
    const taken: string[] = []
    for (const window of windows) {
      await this.holds.expireStale(tx, window, now)
      if (await this.isTaken(tx, window, now)) taken.push(window.resourceId)
    }
    if (taken.length > 0) throw slotTaken(taken)

    // (8) The desk price the dialog showed (ADR-0043), per court in display order: a walk-in is the default group.
    const order = await this.pricing.quoteOrder(
      {
        activityId: body.activityId,
        startsAt,
        minutes: body.minutes,
        courts: courts.map(({ resourceId, addOns }) => ({
          resourceId,
          addOns: addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })),
        })),
        customerProfileId: walkIn ? null : profileId,
        onlineOnly: false,
      },
      now,
    )
    if (order.fingerprint !== body.expectedFingerprint)
      throw conflict(ErrorCodeEnum.PRICE_CHANGED, 'The price has changed since it was shown.', [
        String(order.totalMinor),
        order.fingerprint,
      ])

    // (9) One order; per court the booking, the participant and the event; then every revision-0 line, the one e-mail
    // row and the settlement. Any failure, a 23P01 on any court included, rolls all of it back.
    const updatedBy = staff.userAccountId
    const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null }, select: { id: true } })
    const { id: orderId } = await this.orders.createDraft(tx, {
      centreId: centre.id,
      payerProfileId: profileId,
      currency: centre.currency,
      createdByStaffId: staff.staffMemberId,
      part: { purpose: DuePartPurpose.charge, amountMinor: order.totalMinor, dueAt: endsAt },
      updatedBy,
    })
    const lines: OrderLineDraft[] = []
    const bookingIds: string[] = []
    for (const { resourceId, quote } of order.courts) {
      const booking = await tx.booking
        .create({
          data: {
            centreId: centre.id,
            resourceId,
            activityId: body.activityId,
            orderId,
            bookerProfileId: profileId,
            cancellationPolicyId: policy.id,
            createdByStaffId: staff.staffMemberId,
            status: BookingStatus.confirmed_unpaid,
            source: BookingSource.desk,
            payLater,
            startsAt,
            endsAt,
            qrToken: randomBytes(32).toString('base64url'),
            pricingTrace: quote.trace as unknown as Prisma.InputJsonValue,
            updatedBy,
          },
          select: { id: true },
        })
        .catch((err: unknown) => rethrowBookingOverlap(err, [resourceId]))
      bookingIds.push(booking.id)
      lines.push(...linesFromQuote(quote, booking.id))
      await tx.bookingParticipant.create({
        data: { centreId: centre.id, bookingId: booking.id, personId: self.id, updatedBy },
      })
      await tx.bookingEvent.create({
        data: {
          centreId: centre.id,
          bookingId: booking.id,
          kind: BookingEventKind.created,
          toStatus: BookingStatus.confirmed_unpaid,
          actorKind: ActorKind.staff,
          actorAccountId: staff.userAccountId,
        },
      })
    }
    await this.orders.writeConfirmed(tx, orderId, { lines, updatedBy })
    // As online (design §18.4): one `booking_confirmed` per order; notifications skips a profile without an e-mail.
    await tx.notificationOutbox.createMany({
      data: [
        outboxRow({
          centreId: centre.id,
          recipientProfileId: profileId,
          language: booker.language,
          kind: NotificationKind.booking_confirmed,
          dedupeIds: [orderId],
          payload: { orderId },
          sendAfter: now,
        }),
      ],
      skipDuplicates: true,
    })
    await this.settlement.bookingConfirmed(tx, { orderId, totalMinor: order.totalMinor })

    // (10) The first court's panel with its `siblings`, without a `booking_view`: the creator has just entered the data.
    const [first] = bookingIds
    if (first === undefined) throw new Error('A desk order has at least one booking.')
    return this.panels.panel(tx, first, now)
  }

  /**
   * Whether another active booking overlaps `window` now (the XC-7 pre-check, a courtesy: the exclusion decides). A
   * stale hold does not count (the writes expire it first); `exceptBookingId` is the booking being moved.
   */
  async isTaken(
    tx: TenantTx,
    window: { resourceId: string; startsAt: Date; endsAt: Date },
    now: Date,
    exceptBookingId?: string,
  ): Promise<boolean> {
    const taken = await tx.booking.findFirst({
      where: {
        resourceId: window.resourceId,
        startsAt: { lt: window.endsAt },
        endsAt: { gt: window.startsAt },
        status: { notIn: [...INACTIVE_STATUSES] },
        origin: { not: BookingOrigin.imported_history },
        deletedAt: null,
        NOT: { status: BookingStatus.held, holdExpiresAt: { lte: now } },
        ...(exceptBookingId === undefined ? {} : { id: { not: exceptBookingId } }),
      },
      select: { id: true },
    })
    return taken !== null
  }

  /**
   * Design §2.3 steps 3–4, also a move's target (§2.4): the activity and the court live and linked; the length a
   * multiple of the slot in the desk range and the start on the slot grid from local midnight (400
   * INVALID_BOOKING_LENGTHS); the window inside the court's staff-bookable time of its local date (open minus closures,
   * no horizon) and not before the slot containing now (409 SLOT_UNAVAILABLE). Returns the local date of play.
   */
  async assertBookable(
    body: { activityId: string; resourceId: string; minutes: number },
    window: { resourceId: string; startsAt: Date; endsAt: Date },
    now: Date,
  ): Promise<LocalDate> {
    const tx = this.txHost.tx
    await shareCatalogueRows(tx, body.activityId, [body.resourceId])
    const activity = await tx.activity.findUniqueOrThrow({
      where: { id: body.activityId },
      select: { id: true, slotMinutes: true, minMinutes: true, maxMinutes: true, archivedAt: true },
    })
    const resource = await tx.resource.findUniqueOrThrow({
      where: { id: body.resourceId },
      select: { archivedAt: true, activities: { where: { deletedAt: null }, select: { activityId: true } } },
    })
    if (activity.archivedAt || resource.archivedAt)
      throw conflict(ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'The activity or the court is archived.')
    if (!resource.activities.some((link) => link.activityId === activity.id))
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.RESOURCE_NOT_FOR_ACTIVITY,
        'The resource does not serve this activity.',
      )
    if (!deskMinutes(activity).includes(body.minutes))
      throw invalidLength(
        `The length must be a multiple of ${String(activity.slotMinutes)} minutes from ${String(activity.minMinutes)} to ${String(activity.maxMinutes)}.`,
      )
    const start = localPartsOf(window.startsAt, this.centre().timezone)
    if (!isOnSlotGrid(window.startsAt, start.minute, activity.slotMinutes))
      throw invalidLength(`The start must be on the activity's ${String(activity.slotMinutes)}-minute grid.`)
    const [day] = await this.availability.resolve(tx, {
      from: start.date,
      to: start.date,
      activityId: activity.id,
      resourceIds: [window.resourceId],
      audience: AvailabilityAudienceEnum.STAFF,
      now,
    })
    const inside = (day?.bookable ?? []).some(
      (range) => range.startsAt <= window.startsAt && window.endsAt <= range.endsAt,
    )
    if (!inside || !startsInTime(window.startsAt, activity.slotMinutes, now))
      throw conflict(ErrorCodeEnum.SLOT_UNAVAILABLE, 'This time cannot be booked at the desk.', [window.resourceId])
    return start.date
  }

  /**
   * BKG-5 at the desk (design §2.3): a profile by `payLaterReason` (activity, group, trusted), with the first group
   * that allows it named (sort order); a walk-in (`null`) by the activity's own rule only.
   */
  private async payLaterOf(
    tx: TenantTx,
    profileId: string | null,
    activityId: string,
    date: LocalDate,
    now: Date,
  ): Promise<DeskPayLater> {
    if (profileId === null) {
      const activity = await tx.activity.findUniqueOrThrow({
        where: { id: activityId },
        select: { payLaterAllowed: true },
      })
      return { reason: activity.payLaterAllowed ? PayLaterReasonEnum.ACTIVITY : null, groupName: null }
    }
    const reason = await payLaterReason(tx, { profileId, activityId, date, now })
    if (reason !== PayLaterReasonEnum.GROUP) return { reason, groupName: null }
    const group = await tx.customerGroup.findFirst({
      where: {
        archivedAt: null,
        payLaterAllowed: true,
        memberships: { some: validMembershipsOn(profileId, date, now) },
      },
      select: { name: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    return { reason, groupName: group?.name ?? null }
  }

  /** The walk-in of the body (the DTO sends exactly one of `customerProfileId` and `walkIn`). */
  private walkInOf(body: CreateDeskBookingDto): { firstName: string; lastName: string; phone: string } {
    if (!body.walkIn) throw new Error('A desk booking without customerProfileId has a walkIn (CreateDeskBookingDto).')
    const { firstName, lastName, phone } = body.walkIn
    return { firstName, lastName, phone }
  }

  /** The staff member behind the desk write: every reception route is staff-only (Access.staff). */
  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk booking needs a staff actor (Access.staff).')
    return staff
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A reception route ran without a resolved centre.')
    return centre
  }
}
