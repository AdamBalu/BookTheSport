import { ValidateIf } from 'class-validator'

/** Skips validation only when the value is undefined — unlike @IsOptional(), null IS validated. */
export function NotRequired() {
  return ValidateIf((_obj, value) => value !== undefined)
}
