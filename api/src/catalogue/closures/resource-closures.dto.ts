import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsEnum, IsInt, IsISO8601, IsUUID, Matches, Max, Min } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { DAY_MINUTES } from '../opening-hours/opening-schedules.dto'
import { ReasonText } from '../opening-hours/reason-text'
import { ClosureReasonKindEnum } from './resource-closures.enum'

const REASON_MAX = 120
/** An instant names its offset: a bare local time would be read in the server's zone. */
const EXPLICIT_OFFSET = /T.*(Z|[+-]\d{2}:?\d{2})$/

export class ResourceClosureQueryDto extends PaginatedQuery {
  /** Closures ending after this instant (ISO 8601 with `Z` or an offset, never local time); default now. */
  @ApiProperty({ required: false, format: 'date-time' })
  @NotRequired()
  @IsISO8601({ strict: true })
  @Matches(EXPLICIT_OFFSET, { message: 'endsAfter must name its offset (Z or ±hh:mm).' })
  endsAfter?: string

  /** Only this resource's closures. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  resourceId?: string
}

/**
 * A closure window in centre-local parts (ADR-0037 draft): the api converts them to instants; the web never converts.
 * 400 INVALID_TIME_WINDOW for a start not before the end or a window longer than 366 days.
 */
export class ClosureWindowDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  startsOn: string

  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES - 1, type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(DAY_MINUTES - 1)
  startsAtMinute: number

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  endsOn: string

  /** 1440 is 24:00, the next day's start. */
  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES, type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(DAY_MINUTES)
  endsAtMinute: number
}

/** `GET /resource-closures/impact`: the dialog's banner before a save (minutes arrive as query strings). */
export class ClosureImpactQueryDto extends ClosureWindowDto {
  /** The closure being edited. The count stays the total of affected bookings, not only the newly affected ones. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  excludeClosureId?: string
}

// The minutes arrive as query strings here only; a body keeps them strict integers.
for (const minute of ['startsAtMinute', 'endsAtMinute'] as const)
  Type(() => Number)(ClosureImpactQueryDto.prototype, minute)

/** `POST` and `PATCH` (a full replacement). The end must be after now (400 INVALID_TIME_WINDOW). */
export class SaveResourceClosureDto extends ClosureWindowDto {
  @ApiProperty({ enum: ClosureReasonKindEnum, enumName: 'ClosureReasonKind' })
  @IsEnum(ClosureReasonKindEnum)
  reasonKind: ClosureReasonKindEnum

  /** E.g. "Oprava podlahy". */
  @ApiProperty({ minLength: 1, maxLength: REASON_MAX })
  @ReasonText(REASON_MAX)
  reason: string
}

export class ClosureImpactDto {
  /** Active bookings of the resource overlapping the window; nothing is ever cancelled (RES-7). */
  @ApiProperty({ type: 'integer' })
  affectedBookingCount: number
}

export class ResourceClosureDto extends ClosureImpactDto {
  @ApiProperty()
  id: string

  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date

  /** The start as the centre's wall clock shows it (the form and the caption). */
  @ApiProperty({ format: 'date' })
  startsOn: string

  @ApiProperty({ type: 'integer' })
  startsAtMinute: number

  @ApiProperty({ format: 'date' })
  endsOn: string

  /** 0–1439: an end at 24:00 reads as the next day's 0:00. */
  @ApiProperty({ type: 'integer' })
  endsAtMinute: number

  @ApiProperty({ enum: ClosureReasonKindEnum, enumName: 'ClosureReasonKind' })
  reasonKind: ClosureReasonKindEnum

  @ApiProperty()
  reason: string
}
