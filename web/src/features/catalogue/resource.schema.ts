import { z } from 'zod'

import { CourtSurface } from 'src/api/model'
import {
  ResourcesCreateBody,
  resourcesCreateBodyActivityIdsMax,
  resourcesCreateBodyNameMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { formatMmdd, parseMmdd } from 'src/utils/localTime'

import { catalogueName } from './activitySettings.schema'

import type { CreateResourceDto, ResourceDto } from 'src/api/model'

// "Neuvedeno" in the Povrch dropdown: the api's null surface, which never counts towards the activity's surfaces.
export const NO_SURFACE = 'none'
export const SURFACE_CHOICES = [NO_SURFACE, ...Object.values(CourtSurface)] as const

const PLACEMENTS = ['outdoor', 'indoor'] as const

// The court dialog (G3); the season is two "d. m." texts while "Jen v sezóně" is on.
export const resourceSchema = ResourcesCreateBody.pick({ floodlights: true })
  .extend({
    name: catalogueName(resourcesCreateBodyNameMax),
    activityIds: z
      .array(z.string())
      .min(1, 'catalogue.resource.activitiesRequired')
      .max(resourcesCreateBodyActivityIdsMax, 'catalogue.resource.activitiesRequired'),
    surface: z.enum(SURFACE_CHOICES),
    placement: z.enum(PLACEMENTS),
    seasonal: z.boolean(),
    seasonStart: z.string(),
    seasonEnd: z.string(),
  })
  .superRefine((values, context) => {
    if (!values.seasonal) return
    const start = parseMmdd(values.seasonStart)
    const end = parseMmdd(values.seasonEnd)
    if (start === null) {
      context.addIssue({ code: 'custom', path: ['seasonStart'], message: 'catalogue.resource.seasonInvalid' })
    }
    if (end === null) {
      context.addIssue({ code: 'custom', path: ['seasonEnd'], message: 'catalogue.resource.seasonInvalid' })
    }
    if (start !== null && start === end) {
      context.addIssue({ code: 'custom', path: ['seasonEnd'], message: 'errors.INVALID_SEASON' })
    }
  })
export type ResourceValues = z.infer<typeof resourceSchema>

export const toResourceValues = (resource: ResourceDto | null, activityId: string): ResourceValues => ({
  name: resource?.name ?? '',
  activityIds: resource?.activityIds ?? [activityId],
  surface: resource?.surface ?? NO_SURFACE,
  placement: resource?.indoor ? 'indoor' : 'outdoor',
  floodlights: resource?.floodlights ?? false,
  seasonal: (resource?.season ?? null) !== null,
  seasonStart: resource?.season ? formatMmdd(resource.season.startMmdd) : '',
  seasonEnd: resource?.season ? formatMmdd(resource.season.endMmdd) : '',
})

export const resourceBody = (values: ResourceValues): CreateResourceDto => {
  const start = parseMmdd(values.seasonStart)
  const end = parseMmdd(values.seasonEnd)
  return {
    name: values.name.trim(),
    activityIds: values.activityIds,
    surface: values.surface === NO_SURFACE ? null : values.surface,
    indoor: values.placement === 'indoor',
    floodlights: values.floodlights,
    season: values.seasonal && start !== null && end !== null ? { startMmdd: start, endMmdd: end } : null,
  }
}
