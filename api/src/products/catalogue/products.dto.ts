import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { IncludeArchivedFlag } from '../../common/dto/include-archived.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { ProductKindEnum, ProductStatusEnum } from './products.enum'

/** Passes design §2.1, §7: the bounds of a product's fields. */
const NAME_MIN = 1
const NAME_MAX = 80
const PRICE_MIN = 1
const PRICE_MAX = 10_000_000
export const ITEMS_MIN = 1
export const ITEMS_MAX = 10
const USES_MAX = 999
const VALIDITY_MONTHS = [1, 3, 6, 12] as const
const PERIOD_MONTHS_MIN = 1
const PERIOD_MONTHS_MAX = 36
const HORIZON_MAX = 365
const FREE_MINUTES_MAX = 100_000
export const START_CHOICE_DAYS_DEFAULT = 90
const START_CHOICE_DAYS_MAX = 365

/** Absent = untouched, `null` = explicitly none; any other value must pass the rest. */
const WhenGiven = () => ValidateIf((_dto, value) => value !== undefined && value !== null)

const activityIdOf = (item: ProductItemInputDto) => item.activityId

export class ProductQueryDto {
  @ApiProperty({ enum: ProductKindEnum, enumName: 'ProductKind' })
  @IsEnum(ProductKindEnum)
  kind: ProductKindEnum

  @IncludeArchivedFlag()
  includeArchived?: boolean
}

export class ProductItemDto {
  @ApiProperty()
  activityId: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  activityName: string

  @ApiProperty()
  uses: number

  /** The activity's shortest booking when the item was saved; copied to the allowance at sale. */
  @ApiProperty()
  minutesPerUse: number
}

export class ProductDto {
  @ApiProperty()
  id: string

  @ApiProperty({ enum: ProductKindEnum, enumName: 'ProductKind' })
  kind: ProductKindEnum

  @ApiProperty({ enum: ProductStatusEnum, enumName: 'ProductStatus' })
  status: ProductStatusEnum

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  priceMinor: number

  /** In basis points, one of the currency's curated rates; always 0 on a gift voucher. */
  @ApiProperty()
  vatRateBp: number

  @ApiProperty()
  soldOnline: boolean

  @ApiProperty()
  soldAtDesk: boolean

  /** Everything sold, a membership's free-time passes not counted. */
  @ApiProperty()
  soldCount: number

  @ApiProperty({ enum: VALIDITY_MONTHS, type: Number, nullable: true })
  validityMonths: number | null

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validUntilDate: string | null

  @ApiProperty({ type: Number, nullable: true, minimum: PERIOD_MONTHS_MIN, maximum: PERIOD_MONTHS_MAX })
  periodMonths: number | null

  @ApiProperty({ type: String, nullable: true })
  grantsGroupId: string | null

  @ApiProperty({ type: Number, nullable: true })
  horizonDays: number | null

  @ApiProperty({ type: String, nullable: true })
  freeTimeActivityId: string | null

  @ApiProperty({ type: Number, nullable: true })
  freeMinutesPerPeriod: number | null

  /** A gift voucher's face value: its price. */
  @ApiProperty({ type: Number, nullable: true })
  voucherValueMinor: number | null

  /** Whether a customer may choose when it starts. */
  @ApiProperty()
  startChoice: boolean

  /** How many days ahead of today that start may be. */
  @ApiProperty({ type: 'integer' })
  startChoiceDays: number

  @ApiProperty({ type: [ProductItemDto] })
  items: ProductItemDto[]
}

export class ProductItemInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ minimum: 1, maximum: USES_MAX })
  @IsInt()
  @Min(1)
  @Max(USES_MAX)
  uses: number
}

/**
 * The fields of every kind; which of them a kind takes is the service's check (400 PRODUCT_INVALID, design §2.1): a
 * pass has items and may have a validity, a membership a period and a group, a gift voucher no VAT rate.
 */
export class CreateProductDto {
  @ApiProperty({ enum: ProductKindEnum, enumName: 'ProductKind' })
  @IsEnum(ProductKindEnum)
  kind: ProductKindEnum

  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @PlainName(NAME_MIN, NAME_MAX)
  name: string

  @ApiProperty({ minimum: PRICE_MIN, maximum: PRICE_MAX })
  @IsInt()
  @Min(PRICE_MIN)
  @Max(PRICE_MAX)
  priceMinor: number

  /** Checked against the currency's rates by the service: 400 INVALID_VAT_RATE. Not given on a gift voucher. */
  @ApiProperty({ required: false, type: 'integer' })
  @NotRequired()
  @IsInt()
  vatRateBp?: number

  @ApiProperty()
  @IsBoolean()
  soldOnline: boolean

  @ApiProperty()
  @IsBoolean()
  soldAtDesk: boolean

  @ApiProperty({ required: false, type: [ProductItemInputDto], minItems: ITEMS_MIN, maxItems: ITEMS_MAX })
  @NotRequired()
  @IsArray()
  @ArrayMaxSize(ITEMS_MAX)
  @ArrayUnique(activityIdOf)
  @ValidateNested({ each: true })
  @Type(() => ProductItemInputDto)
  items?: ProductItemInputDto[]

  @ApiProperty({ required: false, enum: VALIDITY_MONTHS, type: Number })
  @NotRequired()
  @IsIn(VALIDITY_MONTHS)
  validityMonths?: number

  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validUntilDate?: string

  @ApiProperty({ required: false, minimum: PERIOD_MONTHS_MIN, maximum: PERIOD_MONTHS_MAX })
  @NotRequired()
  @IsInt()
  @Min(PERIOD_MONTHS_MIN)
  @Max(PERIOD_MONTHS_MAX)
  periodMonths?: number

  /** A group with `joinRule membership`. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  grantsGroupId?: string

  @ApiProperty({ required: false, minimum: 1, maximum: HORIZON_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(HORIZON_MAX)
  horizonDays?: number

  /** Given together with `freeMinutesPerPeriod`. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  freeTimeActivityId?: string

  @ApiProperty({ required: false, minimum: 1, maximum: FREE_MINUTES_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(FREE_MINUTES_MAX)
  freeMinutesPerPeriod?: number
}

/**
 * Any subset, usually one field (autosave); the merged product is validated whole and the change reaches future sales
 * only (XC-26). A new validity replaces the other form of it; `null` = none. The free time's two fields change together.
 */
export class UpdateProductDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @PlainName(NAME_MIN, NAME_MAX)
  name?: string

  @ApiProperty({ required: false, minimum: PRICE_MIN, maximum: PRICE_MAX })
  @NotRequired()
  @IsInt()
  @Min(PRICE_MIN)
  @Max(PRICE_MAX)
  priceMinor?: number

  @ApiProperty({ required: false, type: 'integer' })
  @NotRequired()
  @IsInt()
  vatRateBp?: number

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  soldOnline?: boolean

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  soldAtDesk?: boolean

  @ApiProperty({ required: false, enum: VALIDITY_MONTHS, type: Number, nullable: true })
  @WhenGiven()
  @IsIn(VALIDITY_MONTHS)
  validityMonths?: number | null

  @ApiProperty({ required: false, type: String, format: 'date', nullable: true })
  @WhenGiven()
  @IsLocalDate()
  validUntilDate?: string | null

  @ApiProperty({ required: false, minimum: PERIOD_MONTHS_MIN, maximum: PERIOD_MONTHS_MAX })
  @NotRequired()
  @IsInt()
  @Min(PERIOD_MONTHS_MIN)
  @Max(PERIOD_MONTHS_MAX)
  periodMonths?: number

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  grantsGroupId?: string

  @ApiProperty({ required: false, type: Number, minimum: 1, maximum: HORIZON_MAX, nullable: true })
  @WhenGiven()
  @IsInt()
  @Min(1)
  @Max(HORIZON_MAX)
  horizonDays?: number | null

  @ApiProperty({ required: false, type: String, format: 'uuid', nullable: true })
  @WhenGiven()
  @IsUUID()
  freeTimeActivityId?: string | null

  @ApiProperty({ required: false, type: Number, minimum: 1, maximum: FREE_MINUTES_MAX, nullable: true })
  @WhenGiven()
  @IsInt()
  @Min(1)
  @Max(FREE_MINUTES_MAX)
  freeMinutesPerPeriod?: number | null

  /** A pass or membership with no fixed last day only: the customer may choose its start. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  startChoice?: boolean

  @ApiProperty({ required: false, type: 'integer', minimum: 1, maximum: START_CHOICE_DAYS_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(START_CHOICE_DAYS_MAX)
  startChoiceDays?: number
}

/** The whole list of a pass's services; replaces what was there. */
export class ReplaceProductItemsDto {
  @ApiProperty({ type: [ProductItemInputDto], minItems: ITEMS_MIN, maxItems: ITEMS_MAX })
  @IsArray()
  @ArrayMinSize(ITEMS_MIN)
  @ArrayMaxSize(ITEMS_MAX)
  @ArrayUnique(activityIdOf)
  @ValidateNested({ each: true })
  @Type(() => ProductItemInputDto)
  items: ProductItemInputDto[]
}
