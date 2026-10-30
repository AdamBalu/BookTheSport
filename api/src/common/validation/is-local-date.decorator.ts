import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator'

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** `YYYY-MM-DD` naming a real calendar day (no 2026-02-30). */
const isLocalDate = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  const match = LOCAL_DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/**
 * A centre-local calendar date as the wire carries it, `YYYY-MM-DD` (ADR-0037 draft). Validates the shape only; the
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
