import { applyDecorators } from '@nestjs/common'
import { Transform } from 'class-transformer'
import { IsString } from 'class-validator'

import { CharLength } from './char-length.decorator'
import { NoControlCharacters } from './no-control-characters.decorator'

/**
 * A short display name (an activity, a resource, an add-on, a customer group; XC-19): plain text, NFC, line breaks and
 * tabs folded into one space, trimmed, then `min`–`max` characters (`CharLength`) without control characters. Swagger is declared by
 * the caller (required or not).
 */
export const PlainName = (min: number, max: number) =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string'
        ? value
            .normalize('NFC')
            .replace(/\s*[\t\r\n]+\s*/g, ' ')
            .trim()
        : value,
    ),
    IsString(),
    // A class-validator property decorator takes a string key; Nest's `applyDecorators` types it as string | symbol.
    (target: object, propertyKey: string | symbol) => {
      CharLength(min, max)(target, String(propertyKey))
      NoControlCharacters()(target, String(propertyKey))
    },
  )
