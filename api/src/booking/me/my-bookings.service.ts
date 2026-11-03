import { HttpStatus, Inject, Injectable, StreamableFile } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { BookingEventKind, BookingOrigin, BookingStatus, NotificationKind, Prisma } from '../../../generated/prisma'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductsTenders } from '../../products/tenders/products-tenders.service'
import { SETTLEMENT, Settlement } from '../../sales/settlement/settlement.port'
import { BookingDepositService } from '../bookings/booking-deposit.service'
import { owesByLedger } from '../bookings/booking-status'
import { CANCELLATION_SELECT, CancellationService } from '../cancellation/cancellation.service'
import { BookingCaller, BookingCallerService } from './booking-caller.service'
import { bookingsIcs, ICS_SEQUENCE_SELECT, icsSequenceOf } from './ics'
import {
  CancelBookingDto,
  MyBookingDto,
  MyBookingsQuery,
  MyBookingSummaryDto,
  MyOrderSummaryDto,
} from './my-bookings.dto'
import { MyBookingsScopeEnum } from './my-bookings.enum'
import { MY_BOOKING_SELECT, MY_BOOKING_SUMMARY_SELECT, MyBookingsMapper } from './my-bookings.mapper'

type SummaryRow = Prisma.BookingGetPayload<{ select: typeof MY_BOOKING_SUMMARY_SELECT }>

/** The statuses of a booking that still takes place (design §2.1 "upcoming", with `endsAt > now`). */
const TAKING_PLACE: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

const ICS_TYPE = 'text/calendar; charset=utf-8'

const bookingNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The booking was not found.')
export const orderNotFound = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The order was not found.')

/** Upcoming (design §2.1): active, not held, not imported history, and not over yet. */
const upcomingWhere = (now: Date): Prisma.BookingWhereInput => ({
  status: { in: [...TAKING_PLACE] },
  origin: { not: BookingOrigin.imported_history },
  endsAt: { gt: now },
})

/**
 * Past: the rest, less the live holds (still at checkout), the holds the customer released (architect's call 9) and the
 * ones about to be written so (a deferred release).
 */
const pastWhere = (now: Date): Prisma.BookingWhereInput => ({
  AND: [
    { NOT: upcomingWhere(now) },
    { NOT: { status: BookingStatus.held, holdExpiresAt: { gt: now } } },
    { events: { none: { kind: BookingEventKind.hold_released } } },
    { originalHoldExpiresAt: null },
  ],
})

/**
 * The customer's own bookings (design §5.3; BKG-11, CHK-1): the lists, the detail with its cancellation preview, the
 * cancellation and the `.ics`. Every by-id read is the caller's own booking: another customer's id is as unknown as a
 * made-up one (404, XC-3). Reads and the cancellation run in the request's tenant transaction.
 */
@Injectable()
export class MyBookingsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly callers: BookingCallerService,
    private readonly products: ProductsTenders,
    private readonly cancellation: CancellationService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly deposits: BookingDepositService,
    private readonly mapper: MyBookingsMapper,
  ) {}

  /** `GET /me/bookings`: upcoming by start ascending, past by start descending; the page and the total in one transaction. */
  @Transactional()
  async getAll(query: MyBookingsQuery): Promise<{ data: MyBookingSummaryDto[]; total: number }> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.callers.require()
    const upcoming = query.scope === MyBookingsScopeEnum.UPCOMING
    const where = {
      bookerProfileId: caller.profileId,
      deletedAt: null,
      ...(upcoming ? upcomingWhere(now) : pastWhere(now)),
    }
    const direction = upcoming ? 'asc' : 'desc'
    const rows = await tx.booking.findMany({
      where,
      select: MY_BOOKING_SUMMARY_SELECT,
      // Courts of one order sit side by side: same start, then court display order (§18.6).
      orderBy: [{ startsAt: direction }, { resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }, { id: direction }],
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await tx.booking.count({ where })
    return { data: await this.summariesOf(rows, now), total }
  }

  /**
   * `GET /me/orders`, a page of orders rather than of bookings, so no order splits across pages. An order is upcoming
   * while any of the caller's courts in it is, sorted by the next of those; past otherwise, latest start first. Only the
   * caller's own courts are read, in every state the lists show, so a cancelled or played court stays beside the others.
   */
  @Transactional()
  async getAllOrders(query: MyBookingsQuery): Promise<{ data: MyOrderSummaryDto[]; total: number }> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.callers.require()
    const own = { bookerProfileId: caller.profileId, deletedAt: null }
    const upcoming = await tx.booking.groupBy({
      by: ['orderId'],
      where: { ...own, ...upcomingWhere(now) },
      _min: { startsAt: true },
      orderBy: [{ _min: { startsAt: 'asc' } }, { orderId: 'asc' }],
    })
    const orders =
      query.scope === MyBookingsScopeEnum.UPCOMING
        ? upcoming
        : await tx.booking.groupBy({
            by: ['orderId'],
            where: { ...own, ...pastWhere(now), orderId: { notIn: upcoming.map((order) => order.orderId) } },
            _max: { startsAt: true },
            orderBy: [{ _max: { startsAt: 'desc' } }, { orderId: 'asc' }],
          })
    const start = query.pageNumber * query.pageSize
    const orderIds = orders.slice(start, start + query.pageSize).map((order) => order.orderId)
    const rows = await tx.booking.findMany({
      where: { ...own, orderId: { in: orderIds }, OR: [upcomingWhere(now), pastWhere(now)] },
      select: MY_BOOKING_SUMMARY_SELECT,
      orderBy: [{ startsAt: 'asc' }, { resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }, { id: 'asc' }],
    })
    const summaries = await this.summariesOf(rows, now)
    return {
      data: orderIds.map((orderId) =>
        this.mapper.mapMyOrderSummaryToDto(
          orderId,
          summaries.filter((booking) => booking.orderId === orderId),
        ),
      ),
      total: orders.length,
    }
  }

  private async summariesOf(rows: SummaryRow[], now: Date): Promise<MyBookingSummaryDto[]> {
    const tx = this.txHost.tx
    const ids = rows.map((row) => row.id)
    const settledByBooking = await this.settlement.settledByBooking(tx, ids)
    const endedOutstanding = await this.settlement.outstandingByBooking(
      tx,
      rows.filter((row) => owesByLedger(row, now)).map((row) => row.id),
    )
    const uses = await this.benefitCards.usesOf(tx, ids)
    return this.mapper.mapArrayMyBookingSummaryToDto(rows, {
      timezone: this.callers.centre().timezone,
      settledByBooking,
      endedOutstanding,
      owedByBooking: await this.settlement.owedByBooking(tx, ids, now),
      feeBalances: await this.settlement.feeBalanceByBooking(tx, ids),
      uses,
      passUses: await this.products.passUsesOf(tx, ids),
      payableByOrder: await this.settlement.payableByOrder(tx, [...new Set(rows.map((row) => row.orderId))]),
      now,
    })
  }

  /** `GET /me/bookings/:bookingId`: the detail with its effective status and cancellation preview. */
  async get(bookingId: string): Promise<MyBookingDto> {
    const caller = await this.callers.require()
    await this.ownBooking(caller, bookingId)
    return this.toDto(bookingId, new Date())
  }

  /** `POST /me/bookings/:bookingId/cancel` (design §5.3): the cancellation, then the booking as it now is. */
  @Transactional()
  async cancel(bookingId: string, body: CancelBookingDto): Promise<MyBookingDto> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.callers.require()
    const row = await tx.booking.findFirst({
      where: { id: bookingId, bookerProfileId: caller.profileId, deletedAt: null },
      select: CANCELLATION_SELECT,
    })
    if (!row) throw bookingNotFound()
    await this.cancellation.cancel(tx, row, {
      caller,
      expectedFeeMinor: body.expectedFeeMinor,
      timezone: this.callers.centre().timezone,
      now,
    })
    return this.toDto(bookingId, now)
  }

  /**
   * `GET /me/bookings/:bookingId/calendar.ics`: only for an upcoming booking (else 404, like a foreign id). The file's
   * headers are set only on success, so an error still answers JSON.
   */
  getCalendar(bookingId: string): Promise<StreamableFile> {
    return this.calendarOf({ id: bookingId }, bookingNotFound, 'booking.ics')
  }

  /**
   * `GET /me/orders/:orderId/calendar.ics` (design §18.3): one file with a `VEVENT` per upcoming booking of the caller's
   * own order, in court display order; none (or another customer's order) → 404.
   */
  getOrderCalendar(orderId: string): Promise<StreamableFile> {
    return this.calendarOf({ orderId }, orderNotFound, 'order.ics')
  }

  private async calendarOf(
    scope: Prisma.BookingWhereInput,
    notFound: () => AppException,
    filename: string,
  ): Promise<StreamableFile> {
    const tx = this.txHost.tx
    const now = new Date()
    const caller = await this.callers.require()
    const bookings = await tx.booking.findMany({
      where: { ...scope, bookerProfileId: caller.profileId, deletedAt: null, ...upcomingWhere(now) },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        activity: { select: { name: true } },
        resource: { select: { name: true } },
        ...ICS_SEQUENCE_SELECT,
      },
      orderBy: [{ startsAt: 'asc' }, { resource: { sortOrder: 'asc' } }, { resourceId: 'asc' }],
    })
    if (bookings.length === 0) throw notFound()
    const site = await tx.centreSite.findFirst({
      select: { addressStreet: true, addressPostalCode: true, addressCity: true, addressNote: true },
    })
    const city = [site?.addressPostalCode, site?.addressCity].filter((part) => part).join(' ')
    const ics = bookingsIcs(
      {
        centreSlug: this.callers.centre().slug,
        addressLines: [site?.addressStreet ?? '', city, site?.addressNote ?? ''],
        events: bookings.map((booking) => ({
          id: booking.id,
          activityName: booking.activity.name,
          resourceName: booking.resource.name,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          sequence: icsSequenceOf(booking),
        })),
      },
      now,
    )
    return new StreamableFile(Buffer.from(ics, 'utf8'), {
      type: ICS_TYPE,
      disposition: `attachment; filename="${filename}"`,
    })
  }

  /** The booker's view of a booking (the detail, the confirmation's and the cancellation's answer). */
  async toDto(bookingId: string, now: Date): Promise<MyBookingDto> {
    const tx = this.txHost.tx
    const row = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: MY_BOOKING_SELECT })
    const settledMinor = (await this.settlement.settledByBooking(tx, [row.id])).get(row.id) ?? 0
    const use = (await this.benefitCards.usesOf(tx, [row.id])).get(row.id) ?? null
    const emailQueued = await tx.notificationOutbox.count({
      // One `booking_confirmed` row per order (design §18.4).
      where: { dedupeKey: `${NotificationKind.booking_confirmed}:${row.orderId}` },
    })
    const orderPayableMinor = await this.settlement.payableOf(tx, row.orderId)
    return this.mapper.mapMyBookingToDto(row, {
      timezone: this.callers.centre().timezone,
      settledMinor,
      endedOutstandingMinor: owesByLedger(row, now)
        ? ((await this.settlement.outstandingByBooking(tx, [row.id])).get(row.id) ?? 0)
        : null,
      owedMinor: (await this.settlement.owedByBooking(tx, [row.id], now)).get(row.id) ?? 0,
      feeBalance: (await this.settlement.feeBalanceByBooking(tx, [row.id])).get(row.id) ?? {
        outstandingMinor: 0,
        waivedMinor: 0,
      },
      use,
      passUse: (await this.products.passUsesOf(tx, [row.id])).get(row.id) ?? null,
      voucherMinor: await this.products.voucherMinorOf(tx, row.id),
      paidBy: await this.settlement.paidByOf(tx, row.id),
      orderPayableMinor,
      orderCreditDrawMinor:
        row.status === BookingStatus.confirmed_unpaid
          ? await this.deposits.orderCreditDraw(tx, {
              orderId: row.orderId,
              profileId: row.bookerProfileId,
              payableMinor: orderPayableMinor,
              now,
            })
          : 0,
      preview: await this.cancellation.preview(tx, row, settledMinor, now),
      emailQueued: emailQueued > 0,
      now,
    })
  }

  private async ownBooking(caller: BookingCaller, bookingId: string): Promise<void> {
    const booking = await this.txHost.tx.booking.findFirst({
      where: { id: bookingId, bookerProfileId: caller.profileId, deletedAt: null },
      select: { id: true },
    })
    if (!booking) throw bookingNotFound()
  }
}
