import { Transform } from 'class-transformer'
import { IsString, Length } from 'class-validator'

import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'

/** Line breaks and tabs, with the spaces around them. */
const LINE_BREAKS = /\s*[\t\r\n]+\s*/g

const singleLine = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.normalize('NFC').replace(LINE_BREAKS, ' ').trim() : value

/**
 * The label of an exception or a closure ("Státní svátek", "Oprava podlahy"): plain text (XC-19), NFC, folded onto
 * one line and trimmed, then 1–`max` characters without control characters (NUL included: 400).
 */
export const ReasonText =
  (max: number): PropertyDecorator =>
  (target, propertyKey) => {
    const property = String(propertyKey)
    Transform(singleLine)(target, property)
    IsString()(target, property)
    Length(1, max)(target, property)
    NoControlCharacters()(target, property)
  }
