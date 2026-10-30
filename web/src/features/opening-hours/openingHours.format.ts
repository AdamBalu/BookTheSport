import { resourceClosuresCreateBodyEndsAtMinuteMax } from 'src/api/zod/resource-closures/resource-closures.zod'
import { addDays, formatLocalDate, formatLocalDay, formatMinute, formatShortMinute } from 'src/utils/localTime'
import { isMultiPurpose, resourceLabel } from 'src/utils/resourceLabel'

import type { TFunction } from 'i18next'
import type { ActivityDto, MinuteRangeDto, ResourceClosureDto, ResourceDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

// The whole centre's value in a scope dropdown; every other value is a resource id.
export const CENTRE_SCOPE = 'centre'

// The centre's courts as the page shows them: the live ones to choose from (by label), and the label and kind of
// any court a listed exception or closure names, archived ones included.
export type Courts = {
  choices: AppSelectOption[]
  label: (resourceId: string) => string
  multiPurpose: (resourceId: string) => boolean
}

export const courtsOf = (resources: readonly ResourceDto[], activities: readonly ActivityDto[]): Courts => {
  const byId = new Map(resources.map((resource) => [resource.id, resource]))
  const label = (resourceId: string) => {
    const resource = byId.get(resourceId)
    return resource ? resourceLabel(resource, activities) : ''
  }
  return {
    choices: resources
      .filter((resource) => resource.archivedAt === null)
      .map((resource) => ({ value: resource.id, label: resourceLabel(resource, activities) }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    label,
    multiPurpose: (resourceId) => {
      const resource = byId.get(resourceId)
      return resource ? isMultiPurpose(resource) : false
    },
  }
}

// The live courts, plus the one an edited exception or closure names when it is archived, so its trigger shows it.
export const courtChoices = (courts: Courts, resourceId: string | null) =>
  resourceId === null || courts.choices.some((choice) => choice.value === resourceId)
    ? courts.choices
    : [...courts.choices, { value: resourceId, label: courts.label(resourceId) }]

// "Celé centrum", then the courts by label.
export const scopeOptions = (resourceChoices: readonly AppSelectOption[], t: TFunction): AppSelectOption[] => [
  { value: CENTRE_SCOPE, label: t('openingHours.scope.centre') },
  ...resourceChoices,
]

// The language to format in and today's centre date: a date in another year shows its year.
export type DateContext = { language: string; today: string }

const yearOf = (date: string) => date.slice(0, 4)
const monthOf = (date: string) => date.slice(0, 7)

// "17. 11.", "24.–26. 12.", "30. 11.–2. 12.", "1. 1. 2027" (mockup screen-admin-opening-hours lists).
export const formatDates = (from: string, to: string, { language, today }: DateContext, t: TFunction) => {
  const withYear = yearOf(to) !== yearOf(today)
  const end = formatLocalDate(to, language, withYear)
  if (from === to) return end
  if (monthOf(from) === monthOf(to))
    return t('openingHours.dates.sameMonth', { fromDay: formatLocalDay(from, language), to: end })
  const start = formatLocalDate(from, language, withYear || yearOf(from) !== yearOf(to))
  return t('openingHours.dates.range', { from: start, to: end })
}

export const formatRange = ({ opensMinute, closesMinute }: MinuteRangeDto) =>
  `${formatMinute(opensMinute)}–${formatMinute(closesMinute)}`

// The badge's compact "8–20".
export const formatShortRange = ({ opensMinute, closesMinute }: MinuteRangeDto) =>
  `${formatShortMinute(opensMinute)}–${formatShortMinute(closesMinute)}`

const END_OF_DAY = resourceClosuresCreateBodyEndsAtMinuteMax

// The api answers an end entered as 24:00 as the next day's 0:00; the screen shows it as the day's 24:00.
export const closureEnd = ({ endsOn, endsAtMinute }: Pick<ResourceClosureDto, 'endsOn' | 'endsAtMinute'>) =>
  endsAtMinute === 0 ? { date: addDays(endsOn, -1), minute: END_OF_DAY } : { date: endsOn, minute: endsAtMinute }

// "30. 10. 16:00–18:00", "14.–15. 11. celý den", "3. 11. 7:00 – 5. 11. 22:00".
export const closureWhen = (closure: ResourceClosureDto, context: DateContext, t: TFunction) => {
  const end = closureEnd(closure)
  const { startsOn, startsAtMinute } = closure
  if (startsAtMinute === 0 && end.minute === END_OF_DAY) {
    return t('openingHours.closure.wholeDays', { dates: formatDates(startsOn, end.date, context, t) })
  }
  const startDay = formatDates(startsOn, startsOn, context, t)
  if (end.date === startsOn) {
    return t('openingHours.closure.sameDay', {
      date: startDay,
      range: formatRange({ opensMinute: startsAtMinute, closesMinute: end.minute }),
    })
  }
  return t('openingHours.closure.span', {
    from: t('openingHours.closure.at', { date: startDay, time: formatMinute(startsAtMinute) }),
    to: t('openingHours.closure.at', {
      date: formatDates(end.date, end.date, context, t),
      time: formatMinute(end.minute),
    }),
  })
}

// The closure dialog's "D. M. YYYY H:MM" text for a local date and minute.
export const formatDateTime = (date: string, minute: number, language: string) =>
  `${formatLocalDate(date, language, true)} ${formatMinute(minute)}`
