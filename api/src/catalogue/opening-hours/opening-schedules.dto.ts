import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'

/** Minutes of the local day: 0 is 0:00, 1440 is 24:00 (ERD Choice 32). */
export const DAY_MINUTES = 1440
export const WEEKDAYS = 7
/** One range per weekday in v1 (design §2.4); the array lets a lunch break widen a validator, not the contract. */
const RANGES_MAX = 1

/** A range of one local day; opens < closes, else 400 OPENING_HOURS_INVALID. */
export class MinuteRangeDto {
  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES - 1, type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(DAY_MINUTES - 1)
  opensMinute: number

  @ApiProperty({ minimum: 1, maximum: DAY_MINUTES, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(DAY_MINUTES)
  closesMinute: number
}

/** One ISO weekday (Monday = 1); no range = closed that day. */
export class OpeningDayDto {
  @ApiProperty({ minimum: 1, maximum: WEEKDAYS, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(WEEKDAYS)
  weekday: number

  @ApiProperty({ type: [MinuteRangeDto], maxItems: RANGES_MAX })
  @IsArray()
  @ArrayMaxSize(RANGES_MAX)
  @ValidateNested({ each: true })
  @Type(() => MinuteRangeDto)
  ranges: MinuteRangeDto[]
}

/** One version of the weekly hours, in force from `validFrom` until the next version (design §2.4). */
export class OpeningScheduleDto {
  @ApiProperty()
  id: string

  /** null: the whole centre. */
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  resourceId: string | null

  @ApiProperty({ format: 'date' })
  validFrom: string

  /** A resource version that follows the centre's hours (its `days` are all empty). */
  @ApiProperty()
  usesCentreHours: boolean

  /** The seven weekdays, Monday first. */
  @ApiProperty({ type: [OpeningDayDto] })
  days: OpeningDayDto[]
}

/** The versions of one scope: the one in force today and those still to come. */
export class OpeningSchedulesDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  resourceId: string | null

  /** In force today; null when the scope has no version from today or earlier. */
  @ApiProperty({ type: OpeningScheduleDto, nullable: true })
  current: OpeningScheduleDto | null

  /** `validFrom` after today, ascending. */
  @ApiProperty({ type: [OpeningScheduleDto] })
  upcoming: OpeningScheduleDto[]
}

export class OpeningScheduleQueryDto {
  /** Absent: the centre's own hours. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  resourceId?: string
}

/**
 * `PUT /opening-hours/schedules`: upserts the scope's version for `validFrom` (today or later, else 409
 * OPENING_SCHEDULE_PAST). `days` names each weekday exactly once.
 */
export class SaveOpeningScheduleDto {
  /** null: the whole centre. */
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  resourceId: string | null

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  validFrom: string

  /** Only for a resource, and then every day's `ranges` is empty (else 400 OPENING_HOURS_INVALID). */
  @ApiProperty()
  @IsBoolean()
  usesCentreHours: boolean

  @ApiProperty({ type: [OpeningDayDto], minItems: WEEKDAYS, maxItems: WEEKDAYS })
  @IsArray()
  @ArrayMinSize(WEEKDAYS)
  @ArrayMaxSize(WEEKDAYS)
  @ArrayUnique((day: OpeningDayDto | null) => day?.weekday)
  @ValidateNested({ each: true })
  @Type(() => OpeningDayDto)
  days: OpeningDayDto[]
}
