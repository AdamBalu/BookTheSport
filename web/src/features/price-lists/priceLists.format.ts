import { capitalize } from 'src/utils/capitalize'
import { formatDaySet } from 'src/utils/daySet'
import { formatLocalDate, formatMinute } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type {
  CourtSurface,
  CustomerGroupDto,
  PriceListStatus,
  PriceListSummaryDto,
  ResourceDto,
  SaveSurchargeDto,
} from 'src/api/model'

const SEPARATOR = ' · '
const MINUTES_PER_DAY = 1440
const BP_PER_WHOLE = 10_000

// One page holds every list of a sport and every group (the api: 30 open lists per sport, 20 groups; ADR-0022).
export const PAGE_SIZE = 200
export const GROUP_LIST = { includeArchived: true, pageSize: PAGE_SIZE }
export const CATALOGUE_LIST = { includeArchived: true, pageSize: PAGE_SIZE }

// The curated VAT rates of the centre currency (api `vat-rates.ts`, D7); no rate is preselected.
const VAT_RATES_BP: Record<string, readonly number[]> = { CZK: [2100, 1200, 0], EUR: [2300, 1900, 500, 0] }

export const vatRatesOf = (currency: string) => VAT_RATES_BP[currency] ?? []

export const formatVatRate = (rateBp: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(rateBp / BP_PER_WHOLE)

// The badge of the list on screen: a draft (or a published list being edited) with unsaved changes says so.
export type ListState = 'draft' | 'dirty' | 'published' | 'archived'

export const listState = (status: PriceListStatus, dirty: boolean): ListState =>
  status === 'archived' ? 'archived' : dirty ? 'dirty' : status === 'draft' ? 'draft' : 'published'

export const STATE_TONE = { draft: 'pending', dirty: 'pending', published: 'accent', archived: 'neutral' } as const

// G1: open lists (drafts, and published ones still valid) above; ended and archived ones behind the tail.
export const isClosed = (list: PriceListSummaryDto, today: string) =>
  list.status === 'archived' || (list.status === 'published' && list.validTo !== null && list.validTo < today)

export const dateRange = (validFrom: string, validTo: string | null, locale: string, t: TFunction) =>
  `${formatLocalDate(validFrom, locale, true)} – ${
    validTo === null ? t('priceLists.noEnd') : formatLocalDate(validTo, locale, true)
  }`

// The grid's columns: the default group first, then the open groups, and archived ones only where the list prices
// them (a superseding draft keeps its predecessor's columns).
export const groupColumns = (groups: readonly CustomerGroupDto[], pricedGroupIds: ReadonlySet<string>) =>
  [...groups]
    .filter((group) => group.archivedAt === null || pricedGroupIds.has(group.id))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sortOrder - b.sortOrder)

export type CourtFilter = { indoor: boolean | null; surface: CourtSurface | null; floodlit?: boolean | null }

export const courtsOf = (resources: readonly ResourceDto[], activityId: string) =>
  resources.filter((resource) => resource.archivedAt === null && resource.activityIds.includes(activityId))

export const matchingCourts = (courts: readonly ResourceDto[], { indoor, surface, floodlit = null }: CourtFilter) =>
  courts.filter(
    (court) =>
      (indoor === null || court.indoor === indoor) &&
      (surface === null || court.surface === surface) &&
      (floodlit !== true || court.floodlights),
  )

// G3: "Platí pro kurty" only when the sport's courts differ in surface or roof (or the list already filters).
export const courtsDiffer = (courts: readonly ResourceDto[]) =>
  new Set(courts.map((court) => court.indoor)).size > 1 || new Set(courts.map((court) => court.surface)).size > 1

export const surfacesOf = (courts: readonly ResourceDto[]) => [
  ...new Set(courts.flatMap((court) => (court.surface ? [court.surface] : []))),
]

export const surfaceLabel = (surface: CourtSurface, t: TFunction, locale: string) =>
  capitalize(t(`catalogue.surface.${surface}`), locale)

const windowText = (fromMinute: number, toMinute: number, t: TFunction) => {
  if (fromMinute === 0 && toMinute === MINUTES_PER_DAY) return t('pricing.band.allDay')
  if (toMinute === MINUTES_PER_DAY) return t('priceLists.surcharges.from', { time: formatMinute(fromMinute) })
  return `${formatMinute(fromMinute)}–${formatMinute(toMinute)}`
}

// G5 row: "Osvětlení · +50 Kč/h" over "Po–Ne od 19:00 · venkovní, antuka, s osvětlením".
export const surchargeTitle = (surcharge: SaveSurchargeDto, money: (minor: number) => string, t: TFunction) =>
  `${surcharge.name}${SEPARATOR}${t(`priceLists.surcharges.amount.${surcharge.unit}`, {
    amount: money(surcharge.amountMinor),
  })}`

export const surchargeCaption = (surcharge: SaveSurchargeDto, t: TFunction) => {
  const courts = [
    surcharge.appliesIndoor !== null &&
      t(surcharge.appliesIndoor ? 'priceLists.surcharges.on.indoor' : 'priceLists.surcharges.on.outdoor'),
    surcharge.appliesSurface && t(`catalogue.surface.${surcharge.appliesSurface}`),
    surcharge.appliesFloodlit === true && t('priceLists.surcharges.on.floodlit'),
  ].filter(Boolean)
  return [
    `${formatDaySet(surcharge.weekdays, surcharge.publicHoliday, t)} ${windowText(surcharge.fromMinute, surcharge.toMinute, t)}`,
    courts.length > 0 && courts.join(', '),
  ]
    .filter(Boolean)
    .join(SEPARATOR)
}

// Why a list on screen cannot be edited: archived, ended, or a successor (a draft or a later list) already replaces it.
export type ListLock =
  { kind: 'archived' } | { kind: 'ended'; validTo: string } | { kind: 'superseded'; successor: PriceListSummaryDto }

export const listLock = (
  list: PriceListSummaryDto,
  lists: readonly PriceListSummaryDto[],
  today: string,
): ListLock | null => {
  if (list.status === 'archived') return { kind: 'archived' }
  if (list.status !== 'published') return null
  const successor = lists.find((entry) => entry.id === list.supersededById)
  if (successor) return { kind: 'superseded', successor }
  return list.validTo !== null && list.validTo < today ? { kind: 'ended', validTo: list.validTo } : null
}

export const lockText = (lock: ListLock, t: TFunction, locale: string) => {
  if (lock.kind === 'archived') return t('priceLists.lock.archived')
  if (lock.kind === 'ended') return t('priceLists.lock.ended', { date: formatLocalDate(lock.validTo, locale, true) })
  const key = lock.successor.status === 'draft' ? 'priceLists.lock.draft' : 'priceLists.lock.replaced'
  return t(key, { name: lock.successor.name })
}
