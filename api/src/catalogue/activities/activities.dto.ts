import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  Max,
  Min,
} from 'class-validator'

import { IncludeArchivedQuery } from '../../common/dto/include-archived.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CatalogueName, NAME_MAX, NAME_MIN } from '../catalogue-item.dto'
import { SportPresetEnum } from '../presets/sport-presets'
import { SeasonDto, UnlessNull } from '../resources/resources.dto'
import { CourtSurfaceEnum } from '../resources/resources.enum'
import { BookingPickModeEnum, PaymentMethodEnum } from './activities.enum'

/** Design §2.1 (RES-4): the slot, the bounds of a booking length and the customer horizon. */
const SLOT_MINUTES = [15, 30, 60] as const
export const LENGTH_MAX = 480
const OFFERED_MAX = 8
const HORIZON_MAX = 365

const SportPresetOrNull = () => applyDecorators(UnlessNull(), IsEnum(SportPresetEnum))

export class ActivityQueryDto extends IncludeArchivedQuery {}

export class ActivityDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  /** RES-9: which sport it is, whatever its name says. null: a custom sport. */
  @ApiProperty({ enum: SportPresetEnum, enumName: 'SportPreset', nullable: true })
  sportPreset: SportPresetEnum | null

  /** A preset's own mark, or a custom sport's switch. */
  @ApiProperty()
  racket: boolean

  @ApiProperty()
  sortOrder: number

  @ApiProperty({ enum: SLOT_MINUTES, type: Number })
  slotMinutes: number

  @ApiProperty()
  minMinutes: number

  @ApiProperty()
  maxMinutes: number

  /** What customers are offered, ascending (design §2.1); staff may book any multiple of the slot in [min, max]. */
  @ApiProperty({ type: [Number] })
  offeredMinutes: number[]

  /** Customers book dates up to and including centre-local today + this many days. */
  @ApiProperty()
  horizonDays: number

  @ApiProperty({ enum: BookingPickModeEnum, enumName: 'BookingPickMode' })
  defaultPickMode: BookingPickModeEnum

  @ApiProperty()
  calendarModeEnabled: boolean

  @ApiProperty()
  timeSlotsModeEnabled: boolean

  /** False: a service with no courts (sauna), left out of every picker and calendar, drawn from a pass at the desk. */
  @ApiProperty()
  bookable: boolean

  /** BKG-3: `pass` offers nothing unless a product names the activity, `voucher` nothing without a code. */
  @ApiProperty({ enum: PaymentMethodEnum, enumName: 'PaymentMethod', isArray: true })
  paymentMethods: PaymentMethodEnum[]

  @ApiProperty({ type: Date, nullable: true })
  archivedAt: Date | null

  /** The non-archived resources serving the activity. */
  @ApiProperty()
  resourceCount: number

  /** RES-8: the distinct stated surfaces of its non-archived resources, in enum order; filter only when > 1. */
  @ApiProperty({ enum: CourtSurfaceEnum, enumName: 'CourtSurface', isArray: true })
  surfaces: CourtSurfaceEnum[]

  /** The season every non-archived resource shares, else null (the list caption). */
  @ApiProperty({ type: SeasonDto, nullable: true })
  season: SeasonDto | null
}

/** Design §2.1: the rest takes the create defaults (min = slot, max = max(slot, 120), offered [60], horizon 14). */
export class CreateActivityDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @CatalogueName()
  name: string

  @ApiProperty({ enum: SLOT_MINUTES, type: Number })
  @IsIn(SLOT_MINUTES)
  slotMinutes: number

  /** Absent or null: a custom sport. Never changes `name`; setting one clears a custom sport's racket switch. */
  @ApiProperty({ required: false, enum: SportPresetEnum, enumName: 'SportPreset', nullable: true })
  @NotRequired()
  @SportPresetOrNull()
  sportPreset?: SportPresetEnum | null

  /** A custom sport only: true on a preset → 400 ACTIVITY_RACKET_NOT_CUSTOM. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  racket?: boolean

  /** Absent: as the centre goes, bookable unless Rezervace is off. True with Rezervace off → 404 MODULE_OFF. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  bookable?: boolean
}

/** Any subset; the merged activity is validated whole (400 INVALID_BOOKING_LENGTHS, 400 PICK_MODE_DISABLED). */
export class UpdateActivityDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @CatalogueName()
  name?: string

  /** Absent or null: a custom sport. Never changes `name`; setting one clears a custom sport's racket switch. */
  @ApiProperty({ required: false, enum: SportPresetEnum, enumName: 'SportPreset', nullable: true })
  @NotRequired()
  @SportPresetOrNull()
  sportPreset?: SportPresetEnum | null

  /** A custom sport only: true on a preset → 400 ACTIVITY_RACKET_NOT_CUSTOM. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  racket?: boolean

  @ApiProperty({ required: false, enum: SLOT_MINUTES, type: Number })
  @NotRequired()
  @IsIn(SLOT_MINUTES)
  slotMinutes?: number

  @ApiProperty({ required: false, minimum: SLOT_MINUTES[0], maximum: LENGTH_MAX })
  @NotRequired()
  @IsInt()
  @Min(SLOT_MINUTES[0])
  @Max(LENGTH_MAX)
  minMinutes?: number

  @ApiProperty({ required: false, minimum: SLOT_MINUTES[0], maximum: LENGTH_MAX })
  @NotRequired()
  @IsInt()
  @Min(SLOT_MINUTES[0])
  @Max(LENGTH_MAX)
  maxMinutes?: number

  /** 1–8 distinct multiples of the slot within [min, max]; stored ascending. */
  @ApiProperty({ required: false, type: [Number], minItems: 1, maxItems: OFFERED_MAX })
  @NotRequired()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(OFFERED_MAX)
  @IsInt({ each: true })
  @Min(SLOT_MINUTES[0], { each: true })
  @Max(LENGTH_MAX, { each: true })
  offeredMinutes?: number[]

  @ApiProperty({ required: false, minimum: 1, maximum: HORIZON_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(HORIZON_MAX)
  horizonDays?: number

  @ApiProperty({ required: false, enum: BookingPickModeEnum, enumName: 'BookingPickMode' })
  @NotRequired()
  @IsEnum(BookingPickModeEnum)
  defaultPickMode?: BookingPickModeEnum

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  calendarModeEnabled?: boolean

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  timeSlotsModeEnabled?: boolean

  /** Off while the activity has courts: 409 ACTIVITY_HAS_RESOURCES. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  bookable?: boolean

  /** The whole set; stored in enum order. */
  @ApiProperty({ required: false, enum: PaymentMethodEnum, enumName: 'PaymentMethod', isArray: true })
  @NotRequired()
  @IsArray()
  @ArrayUnique()
  @IsEnum(PaymentMethodEnum, { each: true })
  paymentMethods?: PaymentMethodEnum[]
}
