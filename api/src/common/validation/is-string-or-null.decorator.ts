import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator'

interface IsStringOrNullOptions {
  minLength?: number
  maxLength?: number
}

@ValidatorConstraint({ name: 'IsStringOrNullConstraint', async: false })
class IsStringOrNullConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const options = (args.constraints[0] ?? {}) as IsStringOrNullOptions
    const validString =
      typeof value === 'string' &&
      (options.maxLength === undefined || value.length <= options.maxLength) &&
      (options.minLength === undefined || value.length >= options.minLength)
    return value === null || validString
  }

  defaultMessage(args: ValidationArguments) {
    const options = (args.constraints[0] ?? {}) as IsStringOrNullOptions
    let message = `${args.property} must be string or null`
    if (options.minLength !== undefined || options.maxLength !== undefined) {
      message += ', string must have'
      if (options.minLength !== undefined) message += ` at least ${String(options.minLength)}`
      if (options.minLength !== undefined && options.maxLength !== undefined) message += ' and'
      if (options.maxLength !== undefined) message += ` at most ${String(options.maxLength)}`
      message += ' characters'
    }
    return message + '.'
  }
}

export function IsStringOrNull(options?: IsStringOrNullOptions, validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [options],
      validator: IsStringOrNullConstraint,
    })
  }
}
