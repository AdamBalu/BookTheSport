import { registerDecorator, ValidationArguments } from 'class-validator'

/** Unicode code points, which is what PostgreSQL's `char_length` counts. */
const charLength = (value: string): number => Array.from(value).length

/**
 * `min`–`max` characters as PostgreSQL's `char_length` counts them, for a column with a length CHECK. class-validator's
 * `Length` does not count a variation selector (U+FE0E, U+FE0F), so an emoji like ❤️ is 1 to it and 2 to the CHECK, and
 * a text it passes breaks the CHECK as a 500. The messages are `Length`'s.
 */
export function CharLength(min: number, max: number) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'charLength',
      target: object.constructor,
      propertyName,
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return false
          const length = charLength(value)
          return length >= min && length <= max
        },
        defaultMessage: ({ property, value }: ValidationArguments) => {
          const length = typeof value === 'string' ? charLength(value) : null
          if (!value || (length !== null && length < min))
            return `${property} must be longer than or equal to ${String(min)} characters`
          if (length !== null && length > max)
            return `${property} must be shorter than or equal to ${String(max)} characters`
          return `${property} must be longer than or equal to ${String(min)} and shorter than or equal to ${String(max)} characters`
        },
      },
    })
  }
}
