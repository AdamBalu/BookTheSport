import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator'

const TAB = 0x09
const LINE_FEED = 0x0a
const CARRIAGE_RETURN = 0x0d
const FIRST_PRINTABLE = 0x20
const DELETE = 0x7f

/** C0 controls and DEL, except tab, line feed and carriage return (which the caller folds or normalises). */
const isControl = (code: number): boolean =>
  code === DELETE || (code < FIRST_PRINTABLE && code !== TAB && code !== LINE_FEED && code !== CARRIAGE_RETURN)

const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    if (isControl(value.charCodeAt(index))) return true
  }
  return false
}

/**
 * Plain text never carries control characters (NUL included): rejected with 400. Only strings are checked, so it
 * combines with `IsStringOrNull` for the type and length.
 */
export function NoControlCharacters(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'noControlCharacters',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || !hasControlCharacter(value),
        defaultMessage: (args: ValidationArguments) => `${args.property} must not contain control characters.`,
      },
    })
  }
}
