import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsBoolean, IsString, Length } from 'class-validator'

import { PaginatedQuery } from '../common/dto/paginator.dto'
import { NoControlCharacters } from '../common/validation/no-control-characters.decorator'
import { NotRequired } from '../common/validation/not-required.decorator'

export const NAME_MIN = 1
export const NAME_MAX = 60

const BOOLEAN_STRINGS: Partial<Record<string, boolean>> = { true: true, false: false }

/**
 * The name of an activity, resource or add-on (design §2, XC-19): plain text, NFC, line breaks and tabs folded into
 * one space, trimmed, then 1–60 characters without control characters. Swagger is declared by the caller (required or
 * not).
 */
export const CatalogueName = () =>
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
    Length(NAME_MIN, NAME_MAX),
    // A class-validator property decorator takes a string key; Nest's `applyDecorators` types it as string | symbol.
    (target: object, propertyKey: string | symbol) => {
      NoControlCharacters()(target, String(propertyKey))
    },
  )

/** A catalogue list: non-archived items only, unless `includeArchived=true` ("Archivované (N)"). */
export class IncludeArchivedQuery extends PaginatedQuery {
  @ApiProperty({ required: false, default: false, type: Boolean })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? (BOOLEAN_STRINGS[value] ?? value) : value))
  @IsBoolean()
  includeArchived?: boolean
}
