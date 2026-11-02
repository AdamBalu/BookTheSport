import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { IncludeArchivedQuery } from '../../common/dto/include-archived.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { CatalogueName, NAME_MAX, NAME_MIN } from '../catalogue-item.dto'
import { CourtSurfaceEnum } from './resources.enum'

/** Design §2.2: a resource serves 1–10 activities. */
const ACTIVITIES_MAX = 10
const MMDD_MIN = 101
const MMDD_MAX = 1231
/** RES-10, and the column's CHECK. */
const SURFACE_NAME_MIN = 1
const SURFACE_NAME_MAX = 40
const NO_MARKUP = /^[^<>]*$/

/** `null` is validated as "explicitly none"; any other value must pass the rest. */
export const UnlessNull = () => ValidateIf((_dto, value) => value !== null)

const lowerCase = (value: unknown): unknown => (typeof value === 'string' ? value.toLowerCase() : value)

/** 1–10 distinct activity ids, compared lower-cased. */
const ActivityIds = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map(lowerCase) : value)),
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(ACTIVITIES_MAX),
    ArrayUnique(),
    IsUUID('all', { each: true }),
  )

const SurfaceOrNull = () => applyDecorators(UnlessNull(), IsEnum(CourtSurfaceEnum))

/** Plain text and no markup: customers read it beside a court. */
const SurfaceNameOrNull = () =>
  applyDecorators(
    UnlessNull(),
    PlainName(SURFACE_NAME_MIN, SURFACE_NAME_MAX),
    Matches(NO_MARKUP, { message: 'surfaceName must not contain markup.' }),
  )

const SeasonOrNull = () =>
  applyDecorators(
    UnlessNull(),
    IsObject(),
    ValidateNested(),
    Type(() => SeasonDto),
  )

/** A yearly season (MMDD); a start after the end wraps the year. Not a calendar day → 400 INVALID_SEASON. */
export class SeasonDto {
  @ApiProperty({ minimum: MMDD_MIN, maximum: MMDD_MAX, example: 501 })
  @IsInt()
  @Min(MMDD_MIN)
  @Max(MMDD_MAX)
  startMmdd: number

  @ApiProperty({ minimum: MMDD_MIN, maximum: MMDD_MAX, example: 930 })
  @IsInt()
  @Min(MMDD_MIN)
  @Max(MMDD_MAX)
  endMmdd: number
}

export class ResourceQueryDto extends IncludeArchivedQuery {
  /** Only the resources serving this activity; another centre's or an unknown id → 404. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => lowerCase(value))
  @IsUUID()
  activityId?: string
}

export class ResourceDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  sortOrder: number

  /** The activities it serves, by id. */
  @ApiProperty({ type: [String], format: 'uuid' })
  activityIds: string[]

  /** null: not stated; it never counts towards `ActivityDto.surfaces`. */
  @ApiProperty({ enum: CourtSurfaceEnum, enumName: 'CourtSurface', nullable: true })
  surface: CourtSurfaceEnum | null

  /** RES-10: what an `other` surface is called. A label only: pricing and filters read `surface`. Raw text (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  surfaceName: string | null

  @ApiProperty()
  indoor: boolean

  @ApiProperty()
  floodlights: boolean

  /** null: all year. */
  @ApiProperty({ type: SeasonDto, nullable: true })
  season: SeasonDto | null

  @ApiProperty({ type: Date, nullable: true })
  archivedAt: Date | null
}

/** Every field is required; `null` means explicitly none. */
export class CreateResourceDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @CatalogueName()
  name: string

  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: ACTIVITIES_MAX, uniqueItems: true })
  @ActivityIds()
  activityIds: string[]

  @ApiProperty({ enum: CourtSurfaceEnum, enumName: 'CourtSurface', nullable: true })
  @SurfaceOrNull()
  surface: CourtSurfaceEnum | null

  /** With the surface `other` only, else 400 SURFACE_NAME_NOT_OTHER. */
  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    minLength: SURFACE_NAME_MIN,
    maxLength: SURFACE_NAME_MAX,
  })
  @NotRequired()
  @SurfaceNameOrNull()
  surfaceName?: string | null

  @ApiProperty()
  @IsBoolean()
  indoor: boolean

  @ApiProperty()
  @IsBoolean()
  floodlights: boolean

  @ApiProperty({ type: SeasonDto, nullable: true })
  @SeasonOrNull()
  season: SeasonDto | null
}

/** Any subset; `null` means explicitly none. A changed `activityIds` replaces the served set. */
export class UpdateResourceDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @CatalogueName()
  name?: string

  @ApiProperty({
    required: false,
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: ACTIVITIES_MAX,
    uniqueItems: true,
  })
  @NotRequired()
  @ActivityIds()
  activityIds?: string[]

  @ApiProperty({ required: false, enum: CourtSurfaceEnum, enumName: 'CourtSurface', nullable: true })
  @NotRequired()
  @SurfaceOrNull()
  surface?: CourtSurfaceEnum | null

  /** With the surface `other` only, else 400 SURFACE_NAME_NOT_OTHER; a surface moved off `other` loses its name. */
  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    minLength: SURFACE_NAME_MIN,
    maxLength: SURFACE_NAME_MAX,
  })
  @NotRequired()
  @SurfaceNameOrNull()
  surfaceName?: string | null

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  indoor?: boolean

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  floodlights?: boolean

  @ApiProperty({ required: false, type: SeasonDto, nullable: true })
  @NotRequired()
  @SeasonOrNull()
  season?: SeasonDto | null
}
