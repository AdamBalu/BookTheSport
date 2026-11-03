import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Activity, BookingPickMode, CourtSurface, Prisma, SportPreset } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { CATALOGUE_LIMITS, CatalogueScope, limitReached, nextSortOrder, withNameRule } from '../catalogue-scope'
import { sportPresetFromDto } from '../presets/sport-presets'
import { commonSeason, SeasonColumns } from '../resources/season'
import { ActivityDto, ActivityQueryDto, CreateActivityDto, LENGTH_MAX, UpdateActivityDto } from './activities.dto'
import { ActivitiesMapper, ActivityExtra, ActivitySettings } from './activities.mapper'

/** The audited columns (ADR-0028): the settings and the position. */
const AUDITED_FIELDS = [
  'name',
  'sportPreset',
  'customRacket',
  'sortOrder',
  'slotMinutes',
  'minMinutes',
  'maxMinutes',
  'offeredMinutes',
  'horizonDays',
  'defaultPickMode',
  'calendarModeEnabled',
  'timeSlotsModeEnabled',
  'bookable',
  'paymentMethods',
] as const satisfies readonly (keyof Activity)[]

type AuditedActivity = Pick<Activity, (typeof AUDITED_FIELDS)[number]>

const pick = (values: AuditedActivity): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, values[field]]))

const ORDER_BY: Prisma.ActivityOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]
const OFFERED_MAX = 8
/** Enum order: `ActivityDto.surfaces` lists them so. */
const SURFACE_ORDER = Object.values(CourtSurface)

const nameTaken = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.ACTIVITY_NAME_TAKEN,
    'Another activity of this centre already has this name.',
  )

/** Design §2.1 (RES-4): min and max are multiples of the slot, slot ≤ min ≤ max ≤ 480; 1–8 distinct offered lengths. */
function assertBookingLengths({
  slotMinutes: slot,
  minMinutes: min,
  maxMinutes: max,
  offeredMinutes,
}: ActivitySettings) {
  const multiple = (minutes: number) => minutes % slot === 0
  const valid =
    multiple(min) &&
    multiple(max) &&
    slot <= min &&
    min <= max &&
    max <= LENGTH_MAX &&
    offeredMinutes.length >= 1 &&
    offeredMinutes.length <= OFFERED_MAX &&
    new Set(offeredMinutes).size === offeredMinutes.length &&
    offeredMinutes.every((minutes) => multiple(minutes) && minutes >= min && minutes <= max)
  if (!valid) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.INVALID_BOOKING_LENGTHS,
      'The booking lengths must be distinct multiples of the slot between the minimum and the maximum.',
    )
  }
}

/** BKG-14: the default pick mode is one of the enabled ones (so at least one is on). */
function assertPickModes(settings: ActivitySettings) {
  const enabled =
    settings.defaultPickMode === BookingPickMode.calendar ? settings.calendarModeEnabled : settings.timeSlotsModeEnabled
  if (!enabled) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.PICK_MODE_DISABLED,
      'The default pick mode must be enabled.',
    )
  }
}

/** Sport presets design §5: a preset carries its own racket mark, so only a custom sport takes the switch. */
function assertRacketOnCustom(racket: boolean | undefined, sportPreset: SportPreset | null) {
  if (racket === true && sportPreset !== null) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.ACTIVITY_RACKET_NOT_CUSTOM,
      'The racket setting applies to a custom sport only.',
    )
  }
}

/** RES-1 / RES-4 / BKG-14: the centre's activities (design §2.1, §5). Runs in the request transaction. */
@Injectable()
export class ActivitiesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: CatalogueScope,
    private readonly audit: AuditService,
    private readonly mapper: ActivitiesMapper,
    private readonly centres: CentreContextStore,
  ) {}

  /** The page and the count are one snapshot (the request transaction). */
  async getAll(query: ActivityQueryDto): Promise<{ data: ActivityDto[]; total: number }> {
    const where: Prisma.ActivityWhereInput = query.includeArchived === true ? {} : { archivedAt: null }
    const activities = await this.txHost.tx.activity.findMany({
      where,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.activity.count({ where })
    const extras = await this.extrasOf(activities.map((activity) => activity.id))
    return { data: this.mapper.mapArrayActivityToDto(activities, extras), total }
  }

  /** Archived ones too: what exists runs its course (design §2.7). Another centre's id → 404 (XC-3). */
  async get(activityId: string): Promise<ActivityDto> {
    const activity = await this.findActivity(activityId)
    // The row's id, not the path's: an upper-case UUID passes ParseUUIDPipe and matches the uuid column.
    const extras = await this.extrasOf([activity.id])
    return this.mapper.mapActivityToDto(activity, extras.get(activity.id))
  }

  /** Appended last with the §2.1 defaults; at most 50 non-archived activities. */
  async create(dto: CreateActivityDto): Promise<ActivityDto> {
    await this.scope.lock()
    const modules = this.centres.modules()
    if (dto.bookable === true) requireModule(modules, CentreModuleEnum.RESERVATIONS)
    assertRacketOnCustom(dto.racket, sportPresetFromDto(dto.sportPreset ?? null))
    await this.assertBelowLimit()
    const max = await this.txHost.tx.activity.aggregate({ _max: { sortOrder: true } })
    const data = this.mapper.createActivityFromDto(dto, {
      centreId: this.scope.centreId(),
      sortOrder: nextSortOrder(max),
      updatedBy: this.scope.updatedBy(),
      bookable: dto.bookable ?? modules.reservations,
    })
    const activity = await withNameRule(() => this.txHost.tx.activity.create({ data }), nameTaken)
    await this.audit.record(this.txHost.tx, {
      entityType: 'Activity',
      entityId: activity.id,
      oldValues: null,
      newValues: pick(activity),
    })
    return this.mapper.mapActivityToDto(activity)
  }

  /** The request's keys merged into the activity, validated whole, saved and audited (changed fields only). */
  async update(activityId: string, dto: UpdateActivityDto): Promise<ActivityDto> {
    await this.scope.lock()
    if (dto.bookable === true) requireModule(this.centres.modules(), CentreModuleEnum.RESERVATIONS)
    const activity = await this.findActivity(activityId)
    const settings = this.mapper.patchActivityFromDto(dto, activity)
    assertBookingLengths(settings)
    assertPickModes(settings)
    assertRacketOnCustom(dto.racket, settings.sportPreset)
    if (activity.bookable && !settings.bookable) await this.assertNoResources(activity.id)
    const updated = await withNameRule(
      () =>
        this.txHost.tx.activity.update({
          where: this.whereId(activityId),
          data: { ...settings, updatedBy: this.scope.updatedBy() },
        }),
      nameTaken,
    )
    await this.audit.record(this.txHost.tx, {
      entityType: 'Activity',
      entityId: activity.id,
      oldValues: pick(activity),
      newValues: pick(updated),
    })
    return this.get(activityId)
  }

  /** Idempotent. Hides the activity and its add-ons from the resolver; its resources stay (design §2.7). */
  async archive(activityId: string): Promise<ActivityDto> {
    return this.setArchived(activityId, true)
  }

  /** Idempotent; 409 ACTIVITY_NAME_TAKEN when a non-archived activity took the name meanwhile, and the limit applies. */
  async restore(activityId: string): Promise<ActivityDto> {
    return this.setArchived(activityId, false)
  }

  /**
   * For the resources and add-ons services, under the caller's catalogue lock: the named activities, archived ones
   * included; an unknown or another centre's id (hidden by RLS) → 404 (XC-3).
   */
  async findActivities(activityIds: string[]): Promise<Activity[]> {
    const activities = await this.txHost.tx.activity.findMany({ where: { id: { in: activityIds } } })
    if (activities.length !== new Set(activityIds).size) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'The activity was not found.')
    }
    return activities
  }

  private async setArchived(activityId: string, archived: boolean): Promise<ActivityDto> {
    await this.scope.lock()
    const activity = await this.findActivity(activityId)
    await this.scope.setArchived({ entityType: 'Activity', ...activity }, archived, async (archivedAt) => {
      if (archivedAt === null) await this.assertBelowLimit()
      else await this.scope.assertNoUpcomingBookings({ activityId: activity.id }, 'The activity has upcoming bookings.')
      await withNameRule(
        () =>
          this.txHost.tx.activity.update({
            where: this.whereId(activityId),
            data: { archivedAt, updatedBy: this.scope.updatedBy() },
          }),
        nameTaken,
      )
    })
    return this.get(activityId)
  }

  /** G-V12: a service that is not booked has no courts (passes design §2.1), so they go first. */
  private async assertNoResources(activityId: string): Promise<void> {
    const resources = await this.txHost.tx.resourceActivity.count({
      where: { activityId, resource: { archivedAt: null } },
    })
    if (resources > 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.ACTIVITY_HAS_RESOURCES,
        'The courts must be removed from the activity first.',
      )
    }
  }

  private findActivity(activityId: string): Promise<Activity> {
    return this.txHost.tx.activity.findUniqueOrThrow({ where: this.whereId(activityId) })
  }

  private whereId(activityId: string): Prisma.ActivityWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: activityId } }
  }

  private async assertBelowLimit(): Promise<void> {
    const active = await this.txHost.tx.activity.count({ where: { archivedAt: null } })
    if (active >= CATALOGUE_LIMITS.activities) {
      throw limitReached('The centre already has the maximum number of activities.')
    }
  }

  /**
   * `resourceCount`, `surfaces` and `season` of each activity from its non-archived resources, in one query (design
   * §4: no N+1).
   */
  private async extrasOf(activityIds: string[]): Promise<Map<string, ActivityExtra>> {
    const links = await this.txHost.tx.resourceActivity.findMany({
      where: { activityId: { in: activityIds }, resource: { archivedAt: null } },
      select: {
        activityId: true,
        resource: { select: { surface: true, seasonStartMmdd: true, seasonEndMmdd: true } },
      },
    })
    const byActivity = new Map<string, (SeasonColumns & { surface: CourtSurface | null })[]>()
    for (const { activityId, resource } of links) {
      byActivity.set(activityId, [...(byActivity.get(activityId) ?? []), resource])
    }
    return new Map(
      [...byActivity].map(([activityId, resources]) => [
        activityId,
        {
          resourceCount: resources.length,
          surfaces: SURFACE_ORDER.filter((surface) => resources.some((resource) => resource.surface === surface)),
          season: commonSeason(resources),
        },
      ]),
    )
  }
}
