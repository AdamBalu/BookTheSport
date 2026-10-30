import { z } from 'zod'

import {
  ResourceClosuresCreateBody,
  resourceClosuresCreateBodyEndsAtMinuteMax,
  resourceClosuresCreateBodyReasonMax,
  resourceClosuresCreateBodyStartsAtMinuteMax,
} from 'src/api/zod/resource-closures/resource-closures.zod'
import { parseLocalDateTime } from 'src/utils/localTime'

import { closureEnd, formatDateTime } from './openingHours.format'

import type { ResourceClosureDto, ResourceClosuresGetImpactParams, SaveResourceClosureDto } from 'src/api/model'

// The api's calendar bound for local dates (IsLocalDate).
const FIRST_YEAR = 2000
const LAST_YEAR = 2100

const FORMAT_MESSAGE = 'openingHours.closure.dateTimeFormat'

const localPoint = (text: string) => {
  const point = parseLocalDateTime(text)
  if (!point) return null
  const year = Number(point.date.slice(0, 4))
  return year >= FIRST_YEAR && year <= LAST_YEAR ? point : null
}

const startPoint = (text: string) => {
  const point = localPoint(text)
  return point && point.minute <= resourceClosuresCreateBodyStartsAtMinuteMax ? point : null
}

type LocalPoint = { date: string; minute: number }
const isAfter = (end: LocalPoint, start: LocalPoint) =>
  end.date > start.date || (end.date === start.date && end.minute > start.minute)

// Derived from the generated body: "Od" and "Do" are one "D. M. YYYY H:MM" text each, split on submit; Do may be
// 24:00, Od may not.
export const closureSchema = ResourceClosuresCreateBody.pick({ reasonKind: true })
  .extend({
    resourceId: z.string().min(1, 'validation.required'),
    startsAt: z.string(),
    endsAt: z.string(),
    reason: z
      .string()
      .trim()
      .min(1, 'validation.required')
      .max(resourceClosuresCreateBodyReasonMax, 'validation.tooLong'),
  })
  .superRefine(({ startsAt, endsAt }, context) => {
    const start = startPoint(startsAt)
    const end = localPoint(endsAt)
    if (!start) {
      // "24:00" ends a day; a closure starting then starts at the next day's 0:00.
      const midnight = localPoint(startsAt)?.minute === resourceClosuresCreateBodyEndsAtMinuteMax
      context.addIssue({
        code: 'custom',
        path: ['startsAt'],
        message: midnight ? 'openingHours.closure.startAtDayEnd' : FORMAT_MESSAGE,
      })
    }
    if (!end) context.addIssue({ code: 'custom', path: ['endsAt'], message: FORMAT_MESSAGE })
    if (start && end && !isAfter(end, start)) {
      context.addIssue({ code: 'custom', path: ['endsAt'], message: 'openingHours.validation.order' })
    }
  })
export type ClosureValues = z.infer<typeof closureSchema>

export const toClosureValues = (
  closure: ResourceClosureDto | null,
  resourceId: string,
  language: string,
): ClosureValues => {
  if (!closure) return { resourceId, startsAt: '', endsAt: '', reasonKind: 'repair', reason: '' }
  const end = closureEnd(closure)
  return {
    resourceId: closure.resourceId,
    startsAt: formatDateTime(closure.startsOn, closure.startsAtMinute, language),
    endsAt: formatDateTime(end.date, end.minute, language),
    reasonKind: closure.reasonKind,
    reason: closure.reason,
  }
}

// The window as local parts (the api converts them), or null while it is not a valid window yet.
export const closureWindow = (
  resourceId: string,
  startsAt: string,
  endsAt: string,
  excludeClosureId?: string,
): ResourceClosuresGetImpactParams | null => {
  const start = startPoint(startsAt)
  const end = localPoint(endsAt)
  if (!resourceId || !start || !end || !isAfter(end, start)) return null
  return {
    resourceId,
    startsOn: start.date,
    startsAtMinute: start.minute,
    endsOn: end.date,
    endsAtMinute: end.minute,
    ...(excludeClosureId && { excludeClosureId }),
  }
}

// Only called on values that passed closureSchema.
export const closureBody = (values: ClosureValues): SaveResourceClosureDto => {
  const window = closureWindow(values.resourceId, values.startsAt, values.endsAt)
  return {
    resourceId: values.resourceId,
    startsOn: window?.startsOn ?? '',
    startsAtMinute: window?.startsAtMinute ?? 0,
    endsOn: window?.endsOn ?? '',
    endsAtMinute: window?.endsAtMinute ?? 0,
    reasonKind: values.reasonKind,
    reason: values.reason,
  }
}
