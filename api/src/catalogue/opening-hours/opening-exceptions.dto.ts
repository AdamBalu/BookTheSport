import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsEnum, IsObject, IsUUID, ValidateIf, ValidateNested } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { OpeningExceptionKindEnum } from './opening-exceptions.enum'
import { MinuteRangeDto } from './opening-schedules.dto'
import { ReasonText } from './reason-text'

const REASON_MAX = 80

export class OpeningExceptionQueryDto extends PaginatedQuery {
  /** Exceptions whose `dateTo` is this date or later; default today at the centre. */
  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  endsOnOrAfter?: string

  /** Only this resource's exceptions; absent: every exception, the centre's and the resources'. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  resourceId?: string
}

/**
 * `POST` and `PATCH` (a full replacement) of a date exception (design §2.5). Kind rules (400 OPENING_HOURS_INVALID):
 * `closed_day` has no range, `changed_hours` needs one, `public_holiday` may have one (none = closed) and is centre-wide.
 */
export class SaveOpeningExceptionDto {
  /** null: the whole centre. */
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  resourceId: string | null

  @ApiProperty({ enum: OpeningExceptionKindEnum, enumName: 'OpeningExceptionKind' })
  @IsEnum(OpeningExceptionKindEnum)
  kind: OpeningExceptionKindEnum

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  dateFrom: string

  /** Inclusive; at most 366 days after `dateFrom` (else 400 INVALID_TIME_WINDOW). */
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  dateTo: string

  @ApiProperty({ type: MinuteRangeDto, nullable: true })
  @ValidateIf((_dto, value) => value !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => MinuteRangeDto)
  range: MinuteRangeDto | null

  /** The label shown, e.g. "Státní svátek" or "Vánoce". */
  @ApiProperty({ minLength: 1, maxLength: REASON_MAX })
  @ReasonText(REASON_MAX)
  reason: string
}

export class OpeningExceptionDto {
  @ApiProperty()
  id: string

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  resourceId: string | null

  @ApiProperty({ enum: OpeningExceptionKindEnum, enumName: 'OpeningExceptionKind' })
  kind: OpeningExceptionKindEnum

  @ApiProperty({ format: 'date' })
  dateFrom: string

  @ApiProperty({ format: 'date' })
  dateTo: string

  /** null: closed all day. */
  @ApiProperty({ type: MinuteRangeDto, nullable: true })
  range: MinuteRangeDto | null

  @ApiProperty()
  reason: string
}
