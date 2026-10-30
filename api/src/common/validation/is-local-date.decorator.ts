import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator'

import { parseCalendarDate } from './local-date'

/** The years a centre's configuration may name: beyond them a date is a typo, answered 400 rather than computed. */
const YEAR_MIN = 2000
const YEAR_MAX = 2100

/** `YYYY-MM-DD` naming a real calendar day (no 2026-02-30) in 2000–2100. */
const isLocalDate = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  // The same check `local-time.ts` converts with (review of T4): the two never disagree about a date.
  const parsed = parseCalendarDate(value)
  return typeof parsed === 'object' && parsed.year >= YEAR_MIN && parsed.year <= YEAR_MAX
}

/**
 * A centre-local calendar date as the wire carries it, `YYYY-MM-DD` (ADR-0037 draft). Validates the shape and the 2000–2100 year range only; the
 * conversion to a `@db.Date` value stays in `src/catalogue/availability/local-time.ts`.
 */
export function IsLocalDate(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isLocalDate',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: isLocalDate,
        defaultMessage: (args: ValidationArguments) => `${args.property} must be a calendar date YYYY-MM-DD.`,
      },
    })
  }
}
