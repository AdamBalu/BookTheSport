import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator'

interface IsNumberOrNullOptions {
  min?: number
  max?: number
}

@ValidatorConstraint({ name: 'IsNumberOrNullConstraint', async: false })
class IsNumberOrNullConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const options = (args.constraints[0] ?? {}) as IsNumberOrNullOptions
    const validNumber =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      (options.min === undefined || value >= options.min) &&
      (options.max === undefined || value <= options.max)
    return value === null || validNumber
  }

  defaultMessage(args: ValidationArguments) {
    const options = (args.constraints[0] ?? {}) as IsNumberOrNullOptions
    let message = `${args.property} must be number or null`
    if (options.min !== undefined && options.max !== undefined) {
      message += `, number must be between ${String(options.min)} and ${String(options.max)}`
    } else if (options.min !== undefined) {
      message += `, number must be at least ${String(options.min)}`
    } else if (options.max !== undefined) {
      message += `, number must be at most ${String(options.max)}`
    }
    return message + '.'
  }
}

export function IsNumberOrNull(options?: IsNumberOrNullOptions, validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [options],
      validator: IsNumberOrNullConstraint,
    })
  }
}
