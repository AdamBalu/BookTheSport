import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { ProfileSideDto } from '../card/customer-card.dto'
import { DuplicateReasonEnum } from './duplicates.enum'

/** The duplicates banner and list: at most 20 pairs a page (customers design §4.1). */
const DUPLICATES_PAGE_MAX = 20

export class DuplicatesQuery extends PaginatedQuery {
  // An override replaces every inherited decorator of the field, so the base class's rules are restated.
  @ApiProperty({
    required: false,
    default: DUPLICATES_PAGE_MAX,
    type: 'integer',
    minimum: 1,
    maximum: DUPLICATES_PAGE_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DUPLICATES_PAGE_MAX)
  override pageSize = DUPLICATES_PAGE_MAX
}

/** CUS-4: two live profiles that may be one person; `a` is the older one. */
export class DuplicatePairDto {
  @ApiProperty({ type: ProfileSideDto })
  a: ProfileSideDto

  @ApiProperty({ type: ProfileSideDto })
  b: ProfileSideDto

  @ApiProperty({ enum: DuplicateReasonEnum, enumName: 'DuplicateReason' })
  reason: DuplicateReasonEnum
}

/** "Not the same person": the pair is no longer suggested (idempotent). */
export class DismissDuplicateReqDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 2, maxItems: 2 })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsUUID('all', { each: true })
  profileIds: string[]
}
