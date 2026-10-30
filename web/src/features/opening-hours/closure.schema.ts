import { z } from 'zod'

import {
  ResourceClosuresCreateBody,
  resourceClosuresCreateBodyEndsAtMinuteMax,
  resourceClosuresCreateBodyReasonMax,
  resourceClosuresCreateBodyStartsAtMinuteMax,
} from 'src/api/zod/resource-closures/resource-closures.zod'
import { formatMinute, parseMinute } from 'src/utils/localTime'

import { closureEnd } from './openingHours.format'

import type { ResourceClosureDto, ResourceClosuresGetImpactParams, SaveResourceClosureDto } from 'src/api/model'

const TIME_MESSAGE = 'openingHours.validation.time'

const startMinute = (text: string) => {
  const minute = parseMinute(text)
  return minute !== null && minute <= resourceClosuresCreateBodyStartsAtMinuteMax ? minute : null
}

type Window = { startsOn: string; startsAt: string; endsOn: string; endsAt: string }

// The window as the api's local parts, or null while a time cannot be read or the end is not after the start.
const localParts = ({ startsOn, startsAt, endsOn, endsAt }: Window) => {
  const startsAtMinute = startMinute(startsAt)
  const endsAtMinute = parseMinute(endsAt)
  if (startsAtMinute === null || endsAtMinute === null) return null
  const after = endsOn > startsOn || (endsOn === startsOn && endsAtMinute > startsAtMinute)
  return after ? { startsOn, startsAtMinute, endsOn, endsAtMinute } : null
}

// Derived from the generated body: Od and Do are each a picked day and a typed time ("7:00"); Do may be 24:00, Od not.
export const closureSchema = ResourceClosuresCreateBody.pick({ reasonKind: true, startsOn: true, endsOn: true })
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
  .superRefine((values, context) => {
    const start = startMinute(values.startsAt)
    const end = parseMinute(values.endsAt)
    if (start === null) {
      // "24:00" ends a day; a closure starting then starts at the next day's 0:00.
      const midnight = parseMinute(values.startsAt) === resourceClosuresCreateBodyEndsAtMinuteMax
      context.addIssue({
        code: 'custom',
        path: ['startsAt'],
        message: midnight ? 'openingHours.closure.startAtDayEnd' : TIME_MESSAGE,
      })
    }
    if (end === null) context.addIssue({ code: 'custom', path: ['endsAt'], message: TIME_MESSAGE })
    if (start !== null && end !== null && !localParts(values)) {
      context.addIssue({ code: 'custom', path: ['endsAt'], message: 'openingHours.validation.order' })
    }
  })
export type ClosureValues = z.infer<typeof closureSchema>

// A new closure starts on the centre's today with the times still to type.
export const toClosureValues = (
  closure: ResourceClosureDto | null,
  resourceId: string,
  today: string,
): ClosureValues => {
  if (!closure) {
    return { resourceId, startsOn: today, startsAt: '', endsOn: today, endsAt: '', reasonKind: 'repair', reason: '' }
  }
  const end = closureEnd(closure)
  return {
    resourceId: closure.resourceId,
    startsOn: closure.startsOn,
    startsAt: formatMinute(closure.startsAtMinute),
    endsOn: end.date,
    endsAt: formatMinute(end.minute),
    reasonKind: closure.reasonKind,
    reason: closure.reason,
  }
}

// The window as local parts (the api converts them), or null while it is not a valid window yet.
export const closureWindow = (
  values: Window & { resourceId: string },
  excludeClosureId?: string,
): ResourceClosuresGetImpactParams | null => {
  const parts = localParts(values)
  if (!values.resourceId || !parts) return null
  return { resourceId: values.resourceId, ...parts, ...(excludeClosureId && { excludeClosureId }) }
}

// Only called on values that passed closureSchema.
export const closureBody = (values: ClosureValues): SaveResourceClosureDto => {
  const parts = localParts(values)
  return {
    resourceId: values.resourceId,
    startsOn: values.startsOn,
    startsAtMinute: parts?.startsAtMinute ?? 0,
    endsOn: values.endsOn,
    endsAtMinute: parts?.endsAtMinute ?? 0,
    reasonKind: values.reasonKind,
    reason: values.reason,
  }
}
