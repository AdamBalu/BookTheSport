import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { IncludeArchivedQuery } from '../../common/dto/include-archived.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { PriceListStatusEnum, PriceUnitEnum, SurchargeUnitEnum, SurfaceFilterEnum } from './price-lists.enum'

/** Minutes of the local day: 0 is 0:00, 1440 is 24:00 (ERD Choice 32). */
const DAY_MINUTES = 1440
const WEEKDAYS = 7
/** The `pricing_price_cell_amount` / `pricing_surcharge_amount` CHECKs: up to 100 000 in the centre currency. */
const AMOUNT_MAX = 10_000_000
/** The `pricing_price_list_vat` CHECK; which rates a list may take is the centre currency's (`vat-rates.ts`). */
const VAT_MAX = 10_000
/** Design §2.3: 60 rows and 20 surcharges per list. */
const ROWS_MAX = 60
const SURCHARGES_MAX = 20
/** 20 non-archived groups, plus the archived ones a superseded list priced (design §2.1, §2.4). */
const CELLS_MAX = 40
const LIST_NAME_MAX = 60
const SURCHARGE_NAME_MAX = 40

/** `null` is validated as "explicitly none"; any other value must pass the rest. */
const UnlessNull = () => ValidateIf((_dto, value) => value !== null)

/** ISO weekdays (Monday = 1); distinct and ascending is a service rule (the CHECK accepts `{1,1}`). */
const Weekdays = (min: number) =>
  applyDecorators(
    IsArray(),
    ArrayMinSize(min),
    ArrayMaxSize(WEEKDAYS),
    IsInt({ each: true }),
    Min(1, { each: true }),
    Max(WEEKDAYS, { each: true }),
  )

const Minute = (min: number, max: number) => applyDecorators(IsInt(), Min(min), Max(max))

const Amount = () => applyDecorators(IsInt(), Min(0), Max(AMOUNT_MAX))

/** PRC-1: the lists of one activity: drafts and published ones, archived ones only with `includeArchived=true`. */
export class PriceListQueryDto extends IncludeArchivedQuery {
  /** Another centre's or an unknown activity → 404 (XC-3). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string
}

/** The price of one row for one customer group; a group without a cell pays the default group's price. */
export class PriceCellDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  groupId: string

  /** In minor units of the centre currency, VAT included. */
  @ApiProperty({ minimum: 0, maximum: AMOUNT_MAX, type: 'integer' })
  @Amount()
  amountMinor: number
}

/** A day set × a band (PRC-2, PRC-10): bands never overlap per weekday or for public holidays within a list. */
export class SavePriceRowDto {
  /** Ascending, distinct; empty only for a public-holiday row. */
  @ApiProperty({ type: [Number], minItems: 0, maxItems: WEEKDAYS })
  @Weekdays(0)
  weekdays: number[]

  @ApiProperty()
  @IsBoolean()
  publicHoliday: boolean

  /** A multiple of 15 before `endMinute`. */
  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES - 15, type: 'integer' })
  @Minute(0, DAY_MINUTES - 15)
  startMinute: number

  /** A multiple of 15 after `startMinute`. */
  @ApiProperty({ minimum: 15, maximum: DAY_MINUTES, type: 'integer' })
  @Minute(15, DAY_MINUTES)
  endMinute: number

  @ApiProperty({ type: [PriceCellDto], maxItems: CELLS_MAX })
  @IsArray()
  @ArrayMaxSize(CELLS_MAX)
  @ArrayUnique((cell: PriceCellDto | null) => cell?.groupId)
  @ValidateNested({ each: true })
  @Type(() => PriceCellDto)
  cells: PriceCellDto[]
}

export class PriceRowDto extends SavePriceRowDto {
  @ApiProperty()
  id: string
}

/** PRC-6: a named add-on to the slots it matches, the same for every group. */
export class SaveSurchargeDto {
  @ApiProperty({ minLength: 1, maxLength: SURCHARGE_NAME_MAX })
  @PlainName(1, SURCHARGE_NAME_MAX)
  name: string

  @ApiProperty({ minimum: 0, maximum: AMOUNT_MAX, type: 'integer' })
  @Amount()
  amountMinor: number

  @ApiProperty({ enum: SurchargeUnitEnum, enumName: 'ChargeUnit' })
  @IsEnum(SurchargeUnitEnum)
  unit: SurchargeUnitEnum

  /** Ascending, distinct; empty only for a public-holiday surcharge. */
  @ApiProperty({ type: [Number], minItems: 0, maxItems: WEEKDAYS })
  @Weekdays(0)
  weekdays: number[]

  /** Also on public holidays (whatever their weekday); with no weekday, only on them. */
  @ApiProperty()
  @IsBoolean()
  publicHoliday: boolean

  /** Before `toMinute` (else 400 INVALID_TIME_WINDOW). */
  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES - 1, type: 'integer' })
  @Minute(0, DAY_MINUTES - 1)
  fromMinute: number

  @ApiProperty({ minimum: 1, maximum: DAY_MINUTES, type: 'integer' })
  @Minute(1, DAY_MINUTES)
  toMinute: number

  /** null: indoor and outdoor resources alike. */
  @ApiProperty({ type: Boolean, nullable: true })
  @UnlessNull()
  @IsBoolean()
  appliesIndoor: boolean | null

  /** null: with or without floodlights. */
  @ApiProperty({ type: Boolean, nullable: true })
  @UnlessNull()
  @IsBoolean()
  appliesFloodlit: boolean | null

  /** null: any surface. */
  @ApiProperty({ enum: SurfaceFilterEnum, enumName: 'CourtSurface', nullable: true })
  @UnlessNull()
  @IsEnum(SurfaceFilterEnum)
  appliesSurface: SurfaceFilterEnum | null
}

export class SurchargeDto extends SaveSurchargeDto {
  @ApiProperty()
  id: number
}

/**
 * `PUT /pricing/price-lists/:priceListId` (a draft only) and the body of a create: the whole list, its rows and
 * surcharges replaced.
 */
export class SavePriceListDto {
  @ApiProperty({ minLength: 1, maxLength: LIST_NAME_MAX })
  @PlainName(1, LIST_NAME_MAX)
  name: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  validFrom: string

  /** Inclusive; null = open-ended. On or after `validFrom` (else 400 INVALID_TIME_WINDOW). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  @UnlessNull()
  @IsLocalDate()
  validTo: string | null

  @ApiProperty({ enum: PriceUnitEnum, enumName: 'PriceUnit' })
  @IsEnum(PriceUnitEnum)
  unit: PriceUnitEnum

  /** One of the centre currency's rates in basis points (CZK 2100/1200/0; EUR 2300/1900/500/0). */
  @ApiProperty({ minimum: 0, maximum: VAT_MAX, type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(VAT_MAX)
  vatRateBp: number

  /** null: every surface (RES-8). */
  @ApiProperty({ enum: SurfaceFilterEnum, enumName: 'CourtSurface', nullable: true })
  @UnlessNull()
  @IsEnum(SurfaceFilterEnum)
  surfaceFilter: SurfaceFilterEnum | null

  /** null: indoor and outdoor resources alike (RES-8). */
  @ApiProperty({ type: Boolean, nullable: true })
  @UnlessNull()
  @IsBoolean()
  indoorFilter: boolean | null

  @ApiProperty({ type: [SavePriceRowDto], maxItems: ROWS_MAX })
  @IsArray()
  @ArrayMaxSize(ROWS_MAX)
  @ValidateNested({ each: true })
  @Type(() => SavePriceRowDto)
  rows: SavePriceRowDto[]

  @ApiProperty({ type: [SaveSurchargeDto], maxItems: SURCHARGES_MAX })
  @IsArray()
  @ArrayMaxSize(SURCHARGES_MAX)
  @ValidateNested({ each: true })
  @Type(() => SaveSurchargeDto)
  surcharges: SaveSurchargeDto[]
}

/** `POST /pricing/price-lists`: a new draft; with `supersedesId`, the edit of that published list (ADR-0041 draft). */
export class CreatePriceListDto extends SavePriceListDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** null: a new list; else the published list of the same activity this draft will replace. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @UnlessNull()
  @IsUUID()
  supersedesId: string | null
}

/** A price list without its grid (the list view). */
export class PriceListSummaryDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  activityId: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ enum: PriceListStatusEnum, enumName: 'PriceListStatus' })
  status: PriceListStatusEnum

  /** The published list this one replaces (or replaced). */
  @ApiProperty({ type: String, nullable: true })
  supersedesId: string | null

  /** The non-archived list replacing this one: its open draft or its published successor. */
  @ApiProperty({ type: String, nullable: true })
  supersededById: string | null

  @ApiProperty({ format: 'date' })
  validFrom: string

  @ApiProperty({ type: String, format: 'date', nullable: true })
  validTo: string | null

  @ApiProperty({ enum: PriceUnitEnum, enumName: 'PriceUnit' })
  unit: PriceUnitEnum

  @ApiProperty()
  vatRateBp: number

  @ApiProperty({ enum: SurfaceFilterEnum, enumName: 'CourtSurface', nullable: true })
  surfaceFilter: SurfaceFilterEnum | null

  @ApiProperty({ type: Boolean, nullable: true })
  indoorFilter: boolean | null
}

export class PriceListDto extends PriceListSummaryDto {
  /** Ordered by day set (weekdays, then public holidays) and start. */
  @ApiProperty({ type: [PriceRowDto] })
  rows: PriceRowDto[]

  /** In the order they were saved. */
  @ApiProperty({ type: [SurchargeDto] })
  surcharges: SurchargeDto[]
}
