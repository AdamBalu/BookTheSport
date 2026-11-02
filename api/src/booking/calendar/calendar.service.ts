import { HttpStatus, Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { AvailabilityService } from '../../catalogue/availability/availability.service'
import { AvailabilityAudienceEnum, ResourceDayAvailability } from '../../catalogue/availability/availability.types'
import {
  addDays,
  datesBetween,
  instantAt,
  LocalDate,
  todayIn,
  weekdayOf,
} from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { effectiveStatus, INACTIVE_STATUSES } from '../bookings/booking-status'
import {
  CalendarStampDto,
  ReceptionActivityDto,
  ReceptionDayDto,
  ReceptionDayQuery,
  ReceptionWeekDto,
  ReceptionWeekQuery,
} from './calendar.dto'
import {
  CALENDAR_BOOKING_SELECT,
  CalendarActivity,
  CalendarBookingRow,
  CalendarCourt,
  CalendarExtra,
  CalendarMapper,
} from './calendar.mapper'
import { CalendarStampService, StampWindow } from './calendar-stamp.service'

/** The catalogue's limit on live activities (customer-booking design §4): the activities answer is bounded. */
const ACTIVITIES_MAX = 30
const DAY_END_MINUTE = 1440
const WEEK_DAYS = 7
/** A booking never starts a day or more before it ends (`CalendarStampService`): the index-friendly lower bound. */
const DAY_MS = 86_400_000

const COURT_SELECT = {
  id: true,
  name: true,
  sortOrder: true,
  surface: true,
  surfaceName: true,
  indoor: true,
  floodlights: true,
  archivedAt: true,
} satisfies Prisma.ResourceSelect

const ACTIVITY_SELECT = {
  id: true,
  name: true,
  sportPreset: true,
  archivedAt: true,
  slotMinutes: true,
  minMinutes: true,
  maxMinutes: true,
  resources: { where: { resource: { archivedAt: null } }, select: { resource: { select: COURT_SELECT } } },
} satisfies Prisma.ActivitySelect

type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof ACTIVITY_SELECT }>
type CourtRow = Prisma.ResourceGetPayload<{ select: typeof COURT_SELECT }>

const byDisplayOrder = (a: CourtRow, b: CourtRow): number =>
  a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const courtOf = ({ id, name, surface, surfaceName, indoor, floodlights }: CourtRow): CalendarCourt => ({
  id,
  name,
  surface,
  surfaceName,
  indoor,
  floodlights,
})
const activityOf = (row: ActivityRow): CalendarActivity => ({
  id: row.id,
  name: row.name,
  sportPreset: row.sportPreset,
  slotMinutes: row.slotMinutes,
  minMinutes: row.minMinutes,
  maxMinutes: row.maxMinutes,
  resources: row.resources
    .map(({ resource }) => resource)
    .sort(byDisplayOrder)
    .map(courtOf),
})

/** The Monday of `date`'s week in the centre's calendar. */
const mondayOf = (date: LocalDate): LocalDate => addDays(date, 1 - weekdayOf(date))

interface Calendar {
  centre: ResolvedCentre
  now: Date
  today: LocalDate
}

/** What a view shows: its resources and its dates. */
interface ViewWindow {
  resourceIds: readonly string[]
  dates: readonly LocalDate[]
}

/**
 * The reception calendar's reads (design §5.1, §8.1): the activities, a day of one activity's courts and a week of one
 * court, each with its change stamp. A day is a bounded number of queries in the request's tenant transaction: the
 * activity and its courts, one staff `AvailabilityService.resolve`, the closure reasons, one bookings query (with
 * the total lines, joined), one `SETTLEMENT.settledByBooking`, the bookings' benefit card uses and the stamp statement. The grids show the booker's name only
 * and are not logged personal-data views (design §2.8).
 */
@Injectable()
export class CalendarService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly availability: AvailabilityService,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly benefitCards: BenefitCardUsesService,
    private readonly stamps: CalendarStampService,
    private readonly mapper: CalendarMapper,
  ) {}

  /** `GET /reception/calendar/activities`: live activities with a live court, by sort order. */
  async getActivities(): Promise<ReceptionActivityDto[]> {
    const rows = await this.txHost.tx.activity.findMany({
      where: { archivedAt: null, bookable: true, resources: { some: { resource: { archivedAt: null } } } },
      select: ACTIVITY_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      take: ACTIVITIES_MAX,
    })
    return rows.map((row) => this.mapper.mapActivityToDto(activityOf(row)))
  }

  /** `GET /reception/calendar/day`: every live court of the activity on `date`, with every shown booking on them. */
  async getDay(query: ReceptionDayQuery): Promise<ReceptionDayDto> {
    const calendar = this.calendar()
    const activity = await this.activity(query.activityId)
    const window = { resourceIds: activity.resources.map((court) => court.id), dates: [query.date] }
    const extra = await this.load(activity, window, calendar)
    return this.mapper.mapDayToDto({ ...extra, date: query.date })
  }

  /** `GET /reception/calendar/day/stamp`: the day's change stamp (design §2.7). */
  async getDayStamp(query: ReceptionDayQuery): Promise<CalendarStampDto> {
    const calendar = this.calendar()
    const activity = await this.activity(query.activityId)
    const window = { resourceIds: activity.resources.map((court) => court.id), dates: [query.date] }
    return { stamp: await this.stamp(window, calendar) }
  }

  /** `GET /reception/calendar/week`: one court of the activity, Monday to Sunday, with bookings of every activity. */
  async getWeek(query: ReceptionWeekQuery): Promise<ReceptionWeekDto> {
    const calendar = this.calendar()
    const { activity, court } = await this.court(query)
    const window = { resourceIds: [court.id], dates: this.weekOf(query.date) }
    const extra = await this.load(activity, window, calendar)
    return this.mapper.mapWeekToDto({ ...extra, resource: court, dates: window.dates })
  }

  /** `GET /reception/calendar/week/stamp`: the week's change stamp. */
  async getWeekStamp(query: ReceptionWeekQuery): Promise<CalendarStampDto> {
    const calendar = this.calendar()
    const { court } = await this.court(query)
    return { stamp: await this.stamp({ resourceIds: [court.id], dates: this.weekOf(query.date) }, calendar) }
  }

  private calendar(): Calendar {
    const centre = this.centres.get()
    if (!centre) throw new Error('Reception calendar reads need a resolved centre (CentreScope required).')
    const now = new Date()
    return { centre, now, today: todayIn(centre.timezone, now) }
  }

  private weekOf(date: LocalDate): LocalDate[] {
    const monday = mondayOf(date)
    return datesBetween(monday, addDays(monday, WEEK_DAYS - 1))
  }

  /** Unknown, foreign or not booked → 404 (XC-3); archived → 409 CATALOGUE_ITEM_ARCHIVED, as the booking reads answer it. */
  private async activity(activityId: string): Promise<CalendarActivity> {
    const row = await this.txHost.tx.activity.findUniqueOrThrow({
      where: { id: activityId, bookable: true },
      select: ACTIVITY_SELECT,
    })
    if (row.archivedAt)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'The activity is archived.')
    return activityOf(row)
  }

  /** The week's court: a live court serving the activity, else 404 / 409 / 400 RESOURCE_NOT_FOR_ACTIVITY. */
  private async court(query: ReceptionWeekQuery): Promise<{ activity: CalendarActivity; court: CalendarCourt }> {
    const activity = await this.activity(query.activityId)
    const row = await this.txHost.tx.resource.findUniqueOrThrow({
      where: { id: query.resourceId },
      select: COURT_SELECT,
    })
    if (row.archivedAt)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CATALOGUE_ITEM_ARCHIVED, 'The resource is archived.')
    const court = activity.resources.find((resource) => resource.id === row.id)
    if (!court)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.RESOURCE_NOT_FOR_ACTIVITY,
        'The resource does not serve the activity.',
      )
    return { activity, court }
  }

  private stampWindow(window: ViewWindow, calendar: Calendar): StampWindow {
    const tz = calendar.centre.timezone
    const first = window.dates[0]
    const last = window.dates.at(-1)
    if (first === undefined || last === undefined) throw new Error('A calendar view shows at least one date.')
    return {
      centreId: calendar.centre.id,
      resourceIds: window.resourceIds,
      from: instantAt(first, 0, tz),
      to: instantAt(last, DAY_END_MINUTE, tz),
    }
  }

  private stamp(window: ViewWindow, calendar: Calendar): Promise<string> {
    return this.stamps.stampOf(this.txHost.tx, this.stampWindow(window, calendar), calendar.now)
  }

  /** Design §5.1: the resolve, the shown bookings, their totals and settled amounts, the closure reasons, the stamp. */
  private async load(activity: CalendarActivity, window: ViewWindow, calendar: Calendar): Promise<CalendarExtra> {
    const tx = this.txHost.tx
    const { from, to } = this.stampWindow(window, calendar)
    const availability = await this.resolve(tx, activity, window, calendar.now)
    const bookings = await this.shownBookings(tx, window, { from, to }, calendar.now)
    const ids = bookings.map((booking) => booking.id)
    const closureIds = [...new Set(availability.flatMap((row) => row.closures.map((closure) => closure.closureId)))]
    const closures =
      closureIds.length === 0
        ? []
        : await tx.resourceClosure.findMany({ where: { id: { in: closureIds } }, select: { id: true, reason: true } })
    return {
      activity,
      timezone: calendar.centre.timezone,
      now: calendar.now,
      today: calendar.today,
      stamp: await this.stamp(window, calendar),
      availability,
      bookings,
      settled: await this.settlement.settledByBooking(tx, ids),
      uses: await this.benefitCards.usesOf(tx, ids),
      closureReasons: new Map(closures.map((closure) => [closure.id, closure.reason])),
    }
  }

  private async resolve(
    tx: TenantTx,
    activity: CalendarActivity,
    window: ViewWindow,
    now: Date,
  ): Promise<ResourceDayAvailability[]> {
    const from = window.dates[0]
    const to = window.dates.at(-1)
    if (from === undefined || to === undefined || window.resourceIds.length === 0) return []
    return this.availability.resolve(tx, {
      audience: AvailabilityAudienceEnum.STAFF,
      activityId: activity.id,
      resourceIds: window.resourceIds,
      from,
      to,
      now,
    })
  }

  /**
   * Design §2.1: every booking on the shown resources overlapping the window, whatever its activity, that is not
   * cancelled or expired (a stale hold is expired for every reader) and not deleted; imported history included.
   */
  private async shownBookings(
    tx: TenantTx,
    window: ViewWindow,
    { from, to }: { from: Date; to: Date },
    now: Date,
  ): Promise<CalendarBookingRow[]> {
    if (window.resourceIds.length === 0) return []
    const rows = await tx.booking.findMany({
      where: {
        resourceId: { in: [...window.resourceIds] },
        status: { notIn: [...INACTIVE_STATUSES] },
        deletedAt: null,
        startsAt: { gte: new Date(from.getTime() - DAY_MS), lt: to },
        endsAt: { gt: from },
      },
      select: CALENDAR_BOOKING_SELECT,
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    })
    return rows.filter((row) => {
      const status = effectiveStatus(row, now)
      return status !== 'cancelled' && status !== 'expired'
    })
  }
}
