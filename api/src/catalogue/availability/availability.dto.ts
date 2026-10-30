import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsUUID, ValidateIf } from 'class-validator'

import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { ClosureReasonKindEnum } from '../closures/resource-closures.enum'
import { AvailabilityAudienceEnum } from './availability.types'

/** `GET /catalogue/availability`: `from`…`to` inclusive, at most 31 days (else 400 INVALID_TIME_WINDOW). */
export class AvailabilityQueryDto {
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  from: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  to: string

  /** Only the resources serving this activity. Required for `audience=customer`, whose horizon it sets. */
  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf(
    (dto: AvailabilityQueryDto) => dto.activityId !== undefined || dto.audience === AvailabilityAudienceEnum.CUSTOMER,
  )
  @IsUUID()
  activityId?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  resourceId?: string

  /** `customer`: bookable time is cut to now and to the activity's horizon (RES-4); staff are never limited. */
  @ApiProperty({
    required: false,
    enum: AvailabilityAudienceEnum,
    enumName: 'AvailabilityAudience',
    default: AvailabilityAudienceEnum.STAFF,
  })
  @NotRequired()
  @IsEnum(AvailabilityAudienceEnum)
  audience: AvailabilityAudienceEnum = AvailabilityAudienceEnum.STAFF
}

/** Two instants, `startsAt` < `endsAt` (ISO 8601). */
export class InstantRangeDto {
  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date
}

/** A closure overlapping the day, clipped to it. */
export class AvailabilityClosureDto extends InstantRangeDto {
  @ApiProperty({ format: 'uuid' })
  closureId: string

  @ApiProperty({ enum: ClosureReasonKindEnum, enumName: 'ClosureReasonKind' })
  reasonKind: ClosureReasonKindEnum
}

export class ResourceAvailabilityDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  /** false: outside the resource's season, so nothing is open (RES-3). */
  @ApiProperty()
  inSeason: boolean

  /** The hours after exceptions and the season. */
  @ApiProperty({ type: [InstantRangeDto] })
  open: InstantRangeDto[]

  @ApiProperty({ type: [AvailabilityClosureDto] })
  closures: AvailabilityClosureDto[]

  /** `open` minus `closures`; for customers also cut to now and to the horizon. Bookings are not subtracted. */
  @ApiProperty({ type: [InstantRangeDto] })
  bookable: InstantRangeDto[]
}

export class AvailabilityDayDto {
  @ApiProperty({ format: 'date' })
  date: string

  /** The eligible resources in display order. */
  @ApiProperty({ type: [ResourceAvailabilityDto] })
  resources: ResourceAvailabilityDto[]
}

export class AvailabilityDto {
  /** The centre's IANA time zone: every `date` is local to it. */
  @ApiProperty()
  timezone: string

  /** Every date of the query, ascending. */
  @ApiProperty({ type: [AvailabilityDayDto] })
  days: AvailabilityDayDto[]
}
