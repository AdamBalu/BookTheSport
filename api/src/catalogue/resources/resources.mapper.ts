import { Injectable } from '@nestjs/common'

import { CourtSurface, Prisma, Resource } from '../../../generated/prisma'
import { CreateResourceDto, ResourceDto, UpdateResourceDto } from './resources.dto'
import { CourtSurfaceEnum } from './resources.enum'
import { seasonColumnsOf, seasonOf } from './season'

/** A resource row with the activities it serves. */
export type ResourceWithActivities = Resource & { activities: { activityId: string }[] }

/** The settings an admin edits, as the columns store them (the served activities apart). */
export type ResourceSettings = Pick<
  Resource,
  'name' | 'surface' | 'surfaceName' | 'indoor' | 'floodlights' | 'seasonStartMmdd' | 'seasonEndMmdd'
>

interface ResourceCreateExtra {
  centreId: string
  sortOrder: number
  updatedBy: string
}

export const SURFACES: Record<CourtSurface, CourtSurfaceEnum> = {
  [CourtSurface.clay]: CourtSurfaceEnum.CLAY,
  [CourtSurface.carpet]: CourtSurfaceEnum.CARPET,
  [CourtSurface.concrete]: CourtSurfaceEnum.CONCRETE,
  [CourtSurface.hard]: CourtSurfaceEnum.HARD,
  [CourtSurface.artificial_grass]: CourtSurfaceEnum.ARTIFICIAL_GRASS,
  [CourtSurface.wood]: CourtSurfaceEnum.WOOD,
  [CourtSurface.sand]: CourtSurfaceEnum.SAND,
  [CourtSurface.other]: CourtSurfaceEnum.OTHER,
}

const COURT_SURFACES: Record<CourtSurfaceEnum, CourtSurface> = {
  [CourtSurfaceEnum.CLAY]: CourtSurface.clay,
  [CourtSurfaceEnum.CARPET]: CourtSurface.carpet,
  [CourtSurfaceEnum.CONCRETE]: CourtSurface.concrete,
  [CourtSurfaceEnum.HARD]: CourtSurface.hard,
  [CourtSurfaceEnum.ARTIFICIAL_GRASS]: CourtSurface.artificial_grass,
  [CourtSurfaceEnum.WOOD]: CourtSurface.wood,
  [CourtSurfaceEnum.SAND]: CourtSurface.sand,
  [CourtSurfaceEnum.OTHER]: CourtSurface.other,
}

export const surfaceFromDto = (surface: CourtSurfaceEnum | null): CourtSurface | null =>
  surface === null ? null : COURT_SURFACES[surface]

/** The served activity ids, sorted: the DTO and the audit entry list them alike. */
export const activityIdsOf = (resource: ResourceWithActivities): string[] =>
  resource.activities.map((link) => link.activityId).sort()

@Injectable()
export class ResourcesMapper {
  mapResourceToDto(resource: ResourceWithActivities): ResourceDto {
    return {
      id: resource.id,
      name: resource.name,
      sortOrder: resource.sortOrder,
      activityIds: activityIdsOf(resource),
      surface: resource.surface === null ? null : SURFACES[resource.surface],
      surfaceName: resource.surfaceName,
      indoor: resource.indoor,
      floodlights: resource.floodlights,
      season: seasonOf(resource),
      archivedAt: resource.archivedAt,
    }
  }

  mapArrayResourceToDto(resources: ResourceWithActivities[]): ResourceDto[] {
    return resources.map((resource) => this.mapResourceToDto(resource))
  }

  /** The served activities are written by the service (`ResourceActivity` rows). */
  createResourceFromDto(dto: CreateResourceDto, extra: ResourceCreateExtra): Prisma.ResourceUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      name: dto.name,
      sortOrder: extra.sortOrder,
      surface: surfaceFromDto(dto.surface),
      surfaceName: dto.surfaceName ?? null,
      indoor: dto.indoor,
      floodlights: dto.floodlights,
      ...seasonColumnsOf(dto.season),
      updatedBy: extra.updatedBy,
    }
  }

  /** The resource's settings with the request's keys applied. */
  patchResourceFromDto(dto: UpdateResourceDto, resource: Resource): ResourceSettings {
    const surface = dto.surface === undefined ? resource.surface : surfaceFromDto(dto.surface)
    return {
      name: dto.name ?? resource.name,
      surface,
      // No key: the name stays on `other` and goes with any move off it. A name sent is the service's to check.
      surfaceName:
        dto.surfaceName ??
        (dto.surfaceName === undefined && surface === CourtSurface.other ? resource.surfaceName : null),
      indoor: dto.indoor ?? resource.indoor,
      floodlights: dto.floodlights ?? resource.floodlights,
      ...(dto.season === undefined
        ? { seasonStartMmdd: resource.seasonStartMmdd, seasonEndMmdd: resource.seasonEndMmdd }
        : seasonColumnsOf(dto.season)),
    }
  }
}
