import { z } from 'zod'

import { CourtSurface } from 'src/api/model'
import {
  ResourcesCreateBody,
  resourcesCreateBodyActivityIdsMax,
  resourcesCreateBodyNameMax,
  resourcesCreateBodySurfaceNameMax,
} from 'src/api/zod/catalogue/catalogue.zod'
import { plainName, plainText } from 'src/utils/plainText'

import type { CreateResourceDto, ResourceDto } from 'src/api/model'

// "Neuvedeno" in the Povrch dropdown: the api's null surface, which never counts towards the activity's surfaces.
export const NO_SURFACE = 'none'
export const SURFACE_CHOICES = [NO_SURFACE, ...Object.values(CourtSurface)] as const

const PLACEMENTS = ['outdoor', 'indoor'] as const

// Blank is no name. Customers read it beside a court, so the api refuses markup in it.
const surfaceName = z
  .string()
  .transform((name) => name.normalize('NFC').trim())
  .pipe(
    plainText(resourcesCreateBodySurfaceNameMax).refine(
      (name) => !/[<>]/.test(name),
      'catalogue.resource.surfaceNameMarkup',
    ),
  )

// The court dialog (G3); the season is two days of the year (MMDD) while "Jen v sezóně" is on.
export const resourceSchema = ResourcesCreateBody.pick({ floodlights: true })
  .extend({
    name: plainName(resourcesCreateBodyNameMax),
    activityIds: z
      .array(z.string())
      .min(1, 'catalogue.resource.activitiesRequired')
      .max(resourcesCreateBodyActivityIdsMax, 'catalogue.resource.activitiesTooMany'),
    surface: z.enum(SURFACE_CHOICES),
    surfaceName,
    placement: z.enum(PLACEMENTS),
    seasonal: z.boolean(),
    seasonStart: z.number().nullable(),
    seasonEnd: z.number().nullable(),
  })
  .superRefine((values, context) => {
    if (!values.seasonal) return
    const { seasonStart: start, seasonEnd: end } = values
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
  surfaceName: resource?.surfaceName ?? '',
  placement: resource?.indoor ? 'indoor' : 'outdoor',
  floodlights: resource?.floodlights ?? false,
  seasonal: (resource?.season ?? null) !== null,
  seasonStart: resource?.season?.startMmdd ?? null,
  seasonEnd: resource?.season?.endMmdd ?? null,
})

export const resourceBody = (values: ResourceValues): CreateResourceDto => {
  const { seasonStart: start, seasonEnd: end } = values
  return {
    name: values.name.trim(),
    activityIds: values.activityIds,
    surface: values.surface === NO_SURFACE ? null : values.surface,
    surfaceName: values.surface === 'other' && values.surfaceName !== '' ? values.surfaceName : null,
    indoor: values.placement === 'indoor',
    floodlights: values.floodlights,
    season: values.seasonal && start !== null && end !== null ? { startMmdd: start, endMmdd: end } : null,
  }
}
