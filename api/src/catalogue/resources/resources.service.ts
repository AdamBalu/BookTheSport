import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CourtSurface, Prisma, Resource } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ActivitiesService } from '../activities/activities.service'
import { CATALOGUE_LIMITS, CatalogueScope, itemArchived, limitReached, nextSortOrder } from '../catalogue-scope'
import { CreateResourceDto, ResourceDto, ResourceQueryDto, UpdateResourceDto } from './resources.dto'
import { activityIdsOf, ResourcesMapper, ResourceWithActivities, surfaceFromDto } from './resources.mapper'
import { assertValidSeason } from './season'

/** The audited fields (ADR-0028); the served activities as the sorted `activityIds` (design §4). */
const AUDITED_FIELDS = [
  'name',
  'sortOrder',
  'activityIds',
  'surface',
  'surfaceName',
  'indoor',
  'floodlights',
  'seasonStartMmdd',
  'seasonEndMmdd',
] as const

type AuditedResource = Pick<Resource, Exclude<(typeof AUDITED_FIELDS)[number], 'activityIds'>> & {
  activityIds: string[]
}

const pick = (values: AuditedResource): Record<string, unknown> =>
  Object.fromEntries(AUDITED_FIELDS.map((field) => [field, values[field]]))

const audited = (resource: ResourceWithActivities): Record<string, unknown> =>
  pick({ ...resource, activityIds: activityIdsOf(resource) })

const WITH_ACTIVITIES = { activities: { select: { activityId: true } } } as const satisfies Prisma.ResourceInclude
const ORDER_BY: Prisma.ResourceOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]

const archivedActivity = () => itemArchived('An archived activity gets no new resources.')
const notBookable = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.ACTIVITY_NOT_BOOKABLE,
    'A service that is not booked gets no resources (passes design §2.1).',
  )

/** RES-10: a name only labels the surface `other`, which also keeps a null surface from holding one. */
function assertSurfaceName(surface: CourtSurface | null, surfaceName: string | null) {
  if (surfaceName !== null && surface !== CourtSurface.other) {
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCodeEnum.SURFACE_NAME_NOT_OTHER,
      'A surface name goes with the surface Other only.',
    )
  }
}

/** RES-1 / RES-2 / RES-3 / RES-8: the centre's courts and other resources (design §2.2, §5). */
@Injectable()
export class ResourcesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly scope: CatalogueScope,
    private readonly activities: ActivitiesService,
    private readonly audit: AuditService,
    private readonly mapper: ResourcesMapper,
  ) {}

  /** The page and the count are one snapshot (the request transaction). Another centre's `activityId` → 404. */
  async getAll(query: ResourceQueryDto): Promise<{ data: ResourceDto[]; total: number }> {
    const { activityId } = query
    if (activityId !== undefined) await this.activities.findActivities([activityId])
    const where: Prisma.ResourceWhereInput = {
      ...(query.includeArchived === true ? {} : { archivedAt: null }),
      ...(activityId !== undefined ? { activities: { some: { activityId } } } : {}),
    }
    const resources = await this.txHost.tx.resource.findMany({
      where,
      include: WITH_ACTIVITIES,
      orderBy: ORDER_BY,
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const total = await this.txHost.tx.resource.count({ where })
    return { data: this.mapper.mapArrayResourceToDto(resources), total }
  }

  /** Archived ones too (design §2.7). Another centre's id → 404 (XC-3). */
  async get(resourceId: string): Promise<ResourceDto> {
    return this.mapper.mapResourceToDto(await this.findResource(resourceId))
  }

  /** Appended last; the activities must exist here and not be archived; at most 200 non-archived resources. */
  async create(dto: CreateResourceDto): Promise<ResourceDto> {
    await this.scope.lock()
    assertValidSeason(dto.season)
    assertSurfaceName(surfaceFromDto(dto.surface), dto.surfaceName ?? null)
    const activities = await this.activities.findActivities(dto.activityIds)
    if (activities.some((activity) => activity.archivedAt !== null)) throw archivedActivity()
    if (activities.some((activity) => !activity.bookable)) throw notBookable()
    await this.assertBelowLimit()
    await this.assertNameFree(dto.name, dto.activityIds, null)
    const centreId = this.scope.centreId()
    const updatedBy = this.scope.updatedBy()
    const max = await this.txHost.tx.resource.aggregate({ _max: { sortOrder: true } })
    const { id } = await this.txHost.tx.resource.create({
      data: this.mapper.createResourceFromDto(dto, { centreId, sortOrder: nextSortOrder(max), updatedBy }),
      select: { id: true },
    })
    await this.link(id, dto.activityIds)
    const resource = await this.findResource(id)
    await this.audit.record(this.txHost.tx, {
      entityType: 'Resource',
      entityId: id,
      oldValues: null,
      newValues: audited(resource),
    })
    return this.mapper.mapResourceToDto(resource)
  }

  /**
   * The request's keys merged in; a new `activityIds` replaces the served set (removed links deleted, added ones
   * inserted; an added activity must not be archived, and a live resource keeps one live activity). The name rule
   * applies while the resource is not archived.
   */
  async update(resourceId: string, dto: UpdateResourceDto): Promise<ResourceDto> {
    await this.scope.lock()
    const resource = await this.findResource(resourceId)
    if (dto.season !== undefined) assertValidSeason(dto.season)
    const settings = this.mapper.patchResourceFromDto(dto, resource)
    assertSurfaceName(settings.surface, settings.surfaceName)
    const oldIds = activityIdsOf(resource)
    const activityIds = dto.activityIds ?? oldIds
    const added = activityIds.filter((id) => !oldIds.includes(id))
    const removed = oldIds.filter((id) => !activityIds.includes(id))
    if (dto.activityIds !== undefined) {
      const activities = await this.activities.findActivities(activityIds)
      if (activities.some((activity) => added.includes(activity.id) && activity.archivedAt !== null)) {
        throw archivedActivity()
      }
      if (activities.some((activity) => added.includes(activity.id) && !activity.bookable)) throw notBookable()
      // A live resource keeps serving at least one live activity (as a restore requires).
      if (resource.archivedAt === null && activities.every((activity) => activity.archivedAt !== null)) {
        throw itemArchived('A resource must serve at least one activity that is not archived.')
      }
    }
    if (resource.archivedAt === null) await this.assertNameFree(settings.name, activityIds, resourceId)

    await this.txHost.tx.resource.update({
      where: this.whereId(resourceId),
      data: { ...settings, updatedBy: this.scope.updatedBy() },
    })
    if (removed.length > 0) {
      await this.txHost.tx.resourceActivity.deleteMany({ where: { resourceId, activityId: { in: removed } } })
    }
    await this.link(resourceId, added)
    const updated = await this.findResource(resourceId)
    await this.audit.record(this.txHost.tx, {
      entityType: 'Resource',
      entityId: resource.id,
      oldValues: audited(resource),
      newValues: audited(updated),
    })
    return this.mapper.mapResourceToDto(updated)
  }

  /** Idempotent. The resolver stops offering it; what exists runs its course (design §2.7). */
  async archive(resourceId: string): Promise<ResourceDto> {
    return this.setArchived(resourceId, true)
  }

  /** Idempotent; 409 when all its activities are archived, the name is taken meanwhile, or the limit is reached. */
  async restore(resourceId: string): Promise<ResourceDto> {
    return this.setArchived(resourceId, false)
  }

  private async setArchived(resourceId: string, archived: boolean): Promise<ResourceDto> {
    await this.scope.lock()
    const resource = await this.findResource(resourceId)
    await this.scope.setArchived({ entityType: 'Resource', ...resource }, archived, async (archivedAt) => {
      if (archivedAt === null) await this.assertRestorable(resource)
      else await this.scope.assertNoUpcomingBookings({ resourceId: resource.id }, 'The resource has upcoming bookings.')
      await this.txHost.tx.resource.update({
        where: this.whereId(resourceId),
        data: { archivedAt, updatedBy: this.scope.updatedBy() },
      })
    })
    return this.get(resourceId)
  }

  private async assertRestorable(resource: ResourceWithActivities): Promise<void> {
    const activityIds = activityIdsOf(resource)
    const activities = await this.activities.findActivities(activityIds)
    if (activities.every((activity) => activity.archivedAt !== null)) {
      throw itemArchived('Every activity of this resource is archived.')
    }
    if (activities.some((activity) => !activity.bookable)) throw notBookable()
    await this.assertBelowLimit()
    await this.assertNameFree(resource.name, activityIds, resource.id)
  }

  private findResource(resourceId: string): Promise<ResourceWithActivities> {
    return this.txHost.tx.resource.findUniqueOrThrow({ where: this.whereId(resourceId), include: WITH_ACTIVITIES })
  }

  private whereId(resourceId: string): Prisma.ResourceWhereUniqueInput {
    return { centreId_id: { centreId: this.scope.centreId(), id: resourceId } }
  }

  private async link(resourceId: string, activityIds: string[]): Promise<void> {
    if (activityIds.length === 0) return
    const centreId = this.scope.centreId()
    const updatedBy = this.scope.updatedBy()
    await this.txHost.tx.resourceActivity.createMany({
      data: activityIds.map((activityId) => ({ centreId, resourceId, activityId, updatedBy })),
    })
  }

  private async assertBelowLimit(): Promise<void> {
    const active = await this.txHost.tx.resource.count({ where: { archivedAt: null } })
    if (active >= CATALOGUE_LIMITS.resources) {
      throw limitReached('The centre already has the maximum number of resources.')
    }
  }

  /**
   * Design §2.2: no other non-archived resource that shares one of these activities has this name, case-insensitive
   * (Squash "Kurt 4" and Tenis "Kurt 4" coexist, so no unique index). Checked under the catalogue lock.
   */
  private async assertNameFree(name: string, activityIds: string[], selfId: string | null): Promise<void> {
    const taken = await this.txHost.tx.$queryRaw<{ id: string }[]>`
      SELECT r.id::text AS id
      FROM catalogue_resource r
      JOIN catalogue_resource_activity ra ON ra.centre_id = r.centre_id AND ra.resource_id = r.id
      WHERE r.centre_id = ${this.scope.centreId()}::uuid AND r.archived_at IS NULL
        AND r.id IS DISTINCT FROM ${selfId}::uuid
        AND ra.activity_id = ANY (${activityIds}::uuid[])
        AND lower(r.name) = lower(${name})
      LIMIT 1`
    if (taken.length > 0) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.RESOURCE_NAME_TAKEN,
        'Another resource of the same activity already has this name.',
      )
    }
  }
}
