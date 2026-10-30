import { activitiesUpdateBodyMaxMinutesMax } from 'src/api/zod/catalogue/catalogue.zod'
import { formatMmdd } from 'src/utils/localTime'
import { isMultiPurpose } from 'src/utils/resourceLabel'

import type { TFunction } from 'i18next'
import type { ActivityDto, AddOnDto, ResourceDto, SeasonDto } from 'src/api/model'

const SEPARATOR = ' · '

// One page holds a whole catalogue: the api allows 50 sports, 200 courts and 30 add-ons per sport (design §4).
export const CATALOGUE_PAGE_SIZE = 200
// A sport's add-ons, archived ones included (they are listed behind Archivované).
export const ADD_ON_LIST = { includeArchived: true, pageSize: CATALOGUE_PAGE_SIZE }

export const SLOT_MINUTES = ['15', '30', '60'] as const
export type SlotMinutes = (typeof SLOT_MINUTES)[number]

// The "Rezervovat dopředu" choices; a value saved outside them is offered too.
const HORIZON_DAYS = [1, 2, 3, 7, 14, 21, 28, 30, 60, 90, 180, 365]

const seasonText = (season: SeasonDto, t: TFunction) =>
  t('catalogue.season', { from: formatMmdd(season.startMmdd), to: formatMmdd(season.endMmdd) })

// The list caption (D2): the court count, then the season every court shares, else the slot.
export const activityCaption = (activity: ActivityDto, t: TFunction) =>
  [
    t('catalogue.resourceCount', { count: activity.resourceCount }),
    activity.season ? seasonText(activity.season, t) : t('catalogue.activity.slot', { minutes: activity.slotMinutes }),
  ].join(SEPARATOR)

// The court caption (D3): multi-purpose or outdoor / indoor, the surface, floodlights, the season or all year.
export const resourceCaption = (resource: ResourceDto, t: TFunction) =>
  [
    isMultiPurpose(resource)
      ? t('catalogue.courts.multiPurpose')
      : t(resource.indoor ? 'catalogue.courts.indoor' : 'catalogue.courts.outdoor'),
    resource.surface && t(`catalogue.surface.${resource.surface}`),
    resource.floodlights && t('catalogue.courts.floodlights'),
    resource.season ? seasonText(resource.season, t) : t('catalogue.courts.allYear'),
  ]
    .filter(Boolean)
    .join(SEPARATOR)

// The add-on caption (D1, D4): where it is offered, and " · za hodinu" for a per-hour add-on.
export const addOnCaption = (addOn: Pick<AddOnDto, 'onlineEnabled' | 'unit'>, t: TFunction) =>
  [
    t(addOn.onlineEnabled ? 'catalogue.addOns.online' : 'catalogue.addOns.deskOnly'),
    addOn.unit === 'per_hour' && t('catalogue.addOns.perHour'),
  ]
    .filter(Boolean)
    .join(SEPARATOR)

// An activity reads as outdoor (the sun) only when it has courts and every one of them is outdoor.
export const isOutdoorActivity = (activityId: string, resources: readonly ResourceDto[]) => {
  const served = resources.filter((resource) => resource.activityIds.includes(activityId))
  return served.length > 0 && served.every((resource) => !resource.indoor)
}

export const servesActivity = (activityId: string) => (resource: ResourceDto) =>
  resource.activityIds.includes(activityId)

// Every multiple of the slot from `from` to `to` (a booking is never longer than the api's maximum).
export const lengthsBetween = (slot: number, from: number, to = activitiesUpdateBodyMaxMinutesMax) => {
  const first = Math.ceil(from / slot) * slot
  return Array.from({ length: Math.max(0, Math.floor((to - first) / slot) + 1) }, (_, index) => first + index * slot)
}

export const horizonChoices = (current: number) => [...new Set([...HORIZON_DAYS, current])].sort((a, b) => a - b)

export const capitalize = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
