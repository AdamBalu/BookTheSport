import { applyDecorators } from '@nestjs/common'
import { IsISO8601, Matches, registerDecorator, ValidationArguments } from 'class-validator'

import { YEAR_MAX, YEAR_MIN } from './local-date'

/** An instant names its offset: a bare local time would be read in the server's zone. */
const EXPLICIT_OFFSET = /T.*(Z|[+-]\d{2}:?\d{2})$/
const MINUTE_MS = 60_000

/** The UTC years of the start and of the end (`startsAt + minutes`) lie in the years every local date may name. */
const isInYearWindow = (value: unknown, minutes: unknown): boolean => {
  if (typeof value !== 'string') return false
  const start = Date.parse(value)
  if (Number.isNaN(start)) return false
  const end = start + (typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : 0) * MINUTE_MS
  return [start, end].every((ms) => {
    const year = new Date(ms).getUTCFullYear()
    return year >= YEAR_MIN && year <= YEAR_MAX
  })
}

/**
 * The booking's start and end in 2000–2100, as `IsLocalDate` bounds dates: a far-future instant would otherwise reach
 * a local year the conversions cannot write (a 500, not a 400).
 */
function IsBookingInstant(): PropertyDecorator {
  return function (object: object, propertyName: string | symbol) {
    registerDecorator({
      name: 'isBookingInstant',
      target: object.constructor,
      propertyName: String(propertyName),
      validator: {
        validate: (value: unknown, args: ValidationArguments) =>
          isInYearWindow(value, (args.object as { minutes?: unknown }).minutes),
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} and its end must lie in the years ${String(YEAR_MIN)}-${String(YEAR_MAX)}.`,
      },
    })
  }
}

/**
 * A booking's start on the wire (pricing quotes, customer-booking price checks and holds): ISO 8601 with `Z` or an
 * offset, and with its end (`startsAt + minutes` of the same body) in the years 2000–2100.
 */
export function IsBookingStart() {
  // Applied last to first, as stacked property decorators are: the messages keep the order they had in the DTOs.
  return applyDecorators(
    IsBookingInstant(),
    Matches(EXPLICIT_OFFSET, { message: 'startsAt must name its offset (Z or ±hh:mm).' }),
    IsISO8601({ strict: true }),
  )
}
