import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator'

/**
 * The local part a plain address uses: letters, digits, dot, underscore, hyphen and plus. RFC 5322 also allows
 * `? & = # % ! ' * / ^ { | } ~` and more, which would break out of a `mailto:` link (`x?bcc=…&subject=…@evil.cz` adds
 * recipients and a subject) or of a URL.
 */
const PLAIN_LOCAL_PART = /^[A-Za-z0-9._+-]+$/

/** Whether what stands before the `@` is plain. A value without `@` has nothing to judge here. */
export const hasPlainLocalPart = (value: string): boolean => {
  const at = value.lastIndexOf('@')
  return at < 0 || PLAIN_LOCAL_PART.test(value.slice(0, at))
}

/**
 * On top of `@IsEmail()`: only a plain local part. A value without `@` is left to `@IsEmail()` (one message, not two);
 * only strings are checked, so it combines with the `…OrNull` validators.
 */
export function IsPlainEmail(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isPlainEmail',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate: (value: unknown) => {
          return typeof value !== 'string' || hasPlainLocalPart(value)
        },
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} may use only letters, digits, dots, hyphens, underscores and plus signs before the @.`,
      },
    })
  }
}
