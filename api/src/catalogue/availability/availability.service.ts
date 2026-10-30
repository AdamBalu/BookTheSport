import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { OpeningExceptionKind } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { AvailabilityDto, AvailabilityQueryDto } from './availability.dto'
import { AvailabilityMapper } from './availability.mapper'
import { centreWeekOn, resolveAvailability, resolveCentreDay } from './availability.resolver'
import {
  AvailabilityActivity,
  AvailabilityInput,
  AvailabilityQuery,
  CentreDay,
  MinuteRange,
  ResourceDayAvailability,
} from './availability.types'
import { datesBetween, fromLocalDate, instantAt, LocalDate, toLocalDate } from './local-time'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** Design §4: one query spans at most 31 days, so a call stays a bounded in-memory computation (design §13). */
const MAX_DAYS = 31
const DAY_END_MINUTE = 1440

const invalidWindow = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_TIME_WINDOW, message)

/** A row's nullable hours as the resolver's range: both set, or closed all day. */
const rangeOf = (row: { opensMinute: number | null; closesMinute: number | null }): MinuteRange | null =>
  row.opensMinute === null || row.closesMinute === null
    ? null
    : { opensMinute: row.opensMinute, closesMinute: row.closesMinute }

/**
 * The one source of "when is this resource open and bookable" (design §7, ADR-0039 draft): loads the inputs of a date
 * range under RLS and hands them to the pure resolver. Booking, the reception calendar and pricing call it with their
 * own tenant transaction; exceptions and closures are read with an explicit `deletedAt: null` and never through an
 * `include`, which the soft-delete extension does not filter (T1 review).
 */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly mapper: AvailabilityMapper,
  ) {}

  private timezone(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('Availability needs a resolved centre (CentreScope required).')
    return centre.timezone
  }

  /** `GET /catalogue/availability`, in the request's tenant transaction. */
  async get(query: AvailabilityQueryDto): Promise<AvailabilityDto> {
    const rows = await this.resolve(this.txHost.tx, {
      from: query.from,
      to: query.to,
      audience: query.audience,
      now: new Date(),
      ...(query.activityId !== undefined ? { activityId: query.activityId } : {}),
      ...(query.resourceId !== undefined ? { resourceIds: [query.resourceId] } : {}),
    })
    return this.mapper.mapAvailabilityToDto(rows, {
      timezone: this.timezone(),
      dates: datesBetween(query.from, query.to),
    })
  }

  /**
   * Open and bookable time per resource and date. An unknown or foreign `activityId` / resource id answers 404
   * (XC-3); an archived one resolves to no resources.
   */
  async resolve(tx: TenantTx, query: AvailabilityQuery): Promise<ResourceDayAvailability[]> {
    const days = datesBetween(query.from, query.to).length
    if (days === 0) throw invalidWindow('The window must not end before it starts.')
    if (days > MAX_DAYS) throw invalidWindow(`The window must span at most ${String(MAX_DAYS)} days.`)
    if (query.activityId !== undefined) await tx.activity.findUniqueOrThrow({ where: { id: query.activityId } })
    for (const id of query.resourceIds ?? []) await tx.resource.findUniqueOrThrow({ where: { id } })
    const input = await this.loadInput(tx, query)
    return resolveAvailability(input, query, this.timezone())
  }

  /** The centre's own hours on `date` (its exception, else its version in force): the public hours card. */
  async centreDay(tx: TenantTx, date: LocalDate): Promise<CentreDay> {
    return resolveCentreDay(await this.loadCentreInput(tx, date, date), date, this.timezone())
  }

  /** The weekly hours of the centre's version in force on `date`, Monday first; [] when it has none. */
  async centreWeek(tx: TenantTx, date: LocalDate): Promise<{ weekday: number; ranges: MinuteRange[] }[]> {
    return centreWeekOn(await this.loadCentreInput(tx, date, date), date)
  }

  /** The dates `from`…`to` that are centre public holidays: the price-grid holiday row (PRC-2). */
  async publicHolidays(tx: TenantTx, from: LocalDate, to: LocalDate): Promise<LocalDate[]> {
    const rows = await tx.openingException.findMany({
      where: {
        deletedAt: null,
        resourceId: null,
        kind: OpeningExceptionKind.public_holiday,
        dateFrom: { lte: fromLocalDate(to) },
        dateTo: { gte: fromLocalDate(from) },
      },
      select: { dateFrom: true, dateTo: true },
    })
    const holidays = new Set(rows.flatMap((row) => datesBetween(toLocalDate(row.dateFrom), toLocalDate(row.dateTo))))
    return datesBetween(from, to).filter((date) => holidays.has(date))
  }

  /** Four queries: resources with their activities, schedules with hours, exceptions, closures (design §7). */
  private async loadInput(tx: TenantTx, query: AvailabilityQuery): Promise<AvailabilityInput> {
    const resourceRows = await tx.resource.findMany({
      where: {
        archivedAt: null,
        ...(query.resourceIds ? { id: { in: [...query.resourceIds] } } : {}),
        ...(query.activityId !== undefined ? { activities: { some: { activityId: query.activityId } } } : {}),
      },
      select: {
        id: true,
        seasonStartMmdd: true,
        seasonEndMmdd: true,
        archivedAt: true,
        activities: { select: { activity: { select: { id: true, horizonDays: true, archivedAt: true } } } },
      },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    })
    const activities = new Map<string, AvailabilityActivity>()
    const resources = resourceRows.map(({ activities: served, ...resource }) => {
      for (const { activity } of served) activities.set(activity.id, activity)
      return { ...resource, activityIds: served.map(({ activity }) => activity.id) }
    })
    const resourceIds = resources.map((resource) => resource.id)
    const tz = this.timezone()
    const hours = await this.loadCentreInput(tx, query.from, query.to, resourceIds)
    const closures = await tx.resourceClosure.findMany({
      where: {
        deletedAt: null,
        resourceId: { in: resourceIds },
        startsAt: { lt: instantAt(query.to, DAY_END_MINUTE, tz) },
        endsAt: { gt: instantAt(query.from, 0, tz) },
      },
      select: { id: true, resourceId: true, startsAt: true, endsAt: true, reasonKind: true },
      orderBy: { startsAt: 'asc' },
    })
    return { ...hours, activities: [...activities.values()], resources, closures }
  }

  /** The schedules in force from `from` on and the exceptions overlapping `from`…`to`: the centre's, plus the resources'. */
  private async loadCentreInput(
    tx: TenantTx,
    from: LocalDate,
    to: LocalDate,
    resourceIds: string[] = [],
  ): Promise<AvailabilityInput> {
    const scope = [{ resourceId: null }, ...(resourceIds.length > 0 ? [{ resourceId: { in: resourceIds } }] : [])]
    const schedules = await tx.openingSchedule.findMany({
      where: { OR: scope, validFrom: { lte: fromLocalDate(to) } },
      select: {
        resourceId: true,
        validFrom: true,
        usesCentreHours: true,
        hours: { select: { weekday: true, opensMinute: true, closesMinute: true } },
      },
    })
    const exceptions = await tx.openingException.findMany({
      where: {
        deletedAt: null,
        OR: scope,
        dateFrom: { lte: fromLocalDate(to) },
        dateTo: { gte: fromLocalDate(from) },
      },
      select: {
        resourceId: true,
        kind: true,
        dateFrom: true,
        dateTo: true,
        opensMinute: true,
        closesMinute: true,
        reason: true,
      },
    })
    return {
      activities: [],
      resources: [],
      closures: [],
      schedules: schedules.map((schedule) => ({ ...schedule, validFrom: toLocalDate(schedule.validFrom) })),
      exceptions: exceptions.map(({ opensMinute, closesMinute, dateFrom, dateTo, ...exception }) => ({
        ...exception,
        dateFrom: toLocalDate(dateFrom),
        dateTo: toLocalDate(dateTo),
        range: rangeOf({ opensMinute, closesMinute }),
      })),
    }
  }
}
