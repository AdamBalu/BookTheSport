import { z } from 'zod'

import {
  OpeningExceptionsCreateBody,
  openingExceptionsCreateBodyReasonMax,
} from 'src/api/zod/opening-hours/opening-hours.zod'

import { hoursProblem, hoursSchema, toHoursValues, toRange } from './hours.schema'
import { CENTRE_SCOPE } from './openingHours.format'

import type { OpeningExceptionDto, SaveOpeningExceptionDto } from 'src/api/model'

// Derived from the generated body: the scope is one dropdown value (CENTRE_SCOPE or a court) and the hours are typed.
export const exceptionSchema = OpeningExceptionsCreateBody.pick({ kind: true, dateFrom: true, dateTo: true })
  .extend({
    scope: z.string(),
    hours: hoursSchema,
    reason: z
      .string()
      .trim()
      .min(1, 'validation.required')
      .max(openingExceptionsCreateBodyReasonMax, 'validation.tooLong'),
  })
  .superRefine(({ kind, dateFrom, dateTo, scope, hours }, context) => {
    if (dateTo < dateFrom)
      context.addIssue({ code: 'custom', path: ['dateTo'], message: 'openingHours.validation.dateOrder' })
    if (kind === 'public_holiday' && scope !== CENTRE_SCOPE) {
      context.addIssue({ code: 'custom', path: ['scope'], message: 'openingHours.exception.holidayScope' })
    }
    if (kind === 'changed_hours' && !hours.open) {
      context.addIssue({ code: 'custom', path: ['hours'], message: 'openingHours.exception.hoursRequired' })
    }
    if (kind === 'closed_day' || !hours.open) return
    const problem = hoursProblem(hours)
    if (problem) context.addIssue({ code: 'custom', path: ['hours'], message: problem })
  })
export type ExceptionValues = z.infer<typeof exceptionSchema>

export const toExceptionValues = (exception: OpeningExceptionDto | null, today: string): ExceptionValues =>
  exception
    ? {
        kind: exception.kind,
        dateFrom: exception.dateFrom,
        dateTo: exception.dateTo,
        scope: exception.resourceId ?? CENTRE_SCOPE,
        hours: toHoursValues(exception.range),
        reason: exception.reason,
      }
    : {
        kind: 'closed_day',
        dateFrom: today,
        dateTo: today,
        scope: CENTRE_SCOPE,
        hours: toHoursValues(null),
        reason: '',
      }

// Changed hours always carry their hours (the dialog keeps them open); a holiday only while "Otevřeno" is on.
export const exceptionBody = ({
  kind,
  dateFrom,
  dateTo,
  scope,
  hours,
  reason,
}: ExceptionValues): SaveOpeningExceptionDto => ({
  resourceId: scope === CENTRE_SCOPE ? null : scope,
  kind,
  dateFrom,
  dateTo,
  range: kind !== 'closed_day' && hours.open ? toRange(hours) : null,
  reason,
})
