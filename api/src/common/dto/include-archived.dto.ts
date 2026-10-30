import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsBoolean } from 'class-validator'

import { NotRequired } from '../validation/not-required.decorator'
import { PaginatedQuery } from './paginator.dto'

const BOOLEAN_STRINGS: Partial<Record<string, boolean>> = { true: true, false: false }

/** A configuration list (catalogue items, customer groups): non-archived only, unless `includeArchived=true`. */
export class IncludeArchivedQuery extends PaginatedQuery {
  @ApiProperty({ required: false, default: false, type: Boolean })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? (BOOLEAN_STRINGS[value] ?? value) : value))
  @IsBoolean()
  includeArchived?: boolean
}
