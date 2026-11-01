import { ApiProperty } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDivisibleBy,
  IsInt,
  Max,
  Min,
  ValidateIf,
} from 'class-validator'

import { Currency } from '../../../generated/prisma'
import { NotRequired } from '../../common/validation/not-required.decorator'

const PRESETS_MAX = 6
const EXPIRY_MONTHS_MIN = 3
const EXPIRY_MONTHS_MAX = 120
/** A whole unit of either currency: a top-up never rounds (credit design §2.3). */
const WHOLE_UNIT_MINOR = 100
/** Far above any top-up and below the int4 columns' limit. */
const AMOUNT_MAX = 2_000_000_000

export class CreditSettingsDto {
  @ApiProperty({ type: 'integer', isArray: true })
  presetsMinor: number[]

  @ApiProperty()
  customAllowed: boolean

  @ApiProperty({ type: 'integer', nullable: true })
  customMinMinor: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  customMaxMinor: number | null

  /** Null: credit never expires. */
  @ApiProperty({ type: 'integer', nullable: true })
  expiryMonths: number | null

  @ApiProperty()
  payoutAllowed: boolean

  /** Read-only (ADR-0046). */
  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency
}

/** Autosave: the one field the admin just left. */
export class PatchCreditSettingsDto {
  @ApiProperty({ required: false, type: 'integer', isArray: true, maxItems: PRESETS_MAX })
  @NotRequired()
  @IsArray()
  @ArrayMaxSize(PRESETS_MAX)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(WHOLE_UNIT_MINOR, { each: true })
  @Max(AMOUNT_MAX, { each: true })
  @IsDivisibleBy(WHOLE_UNIT_MINOR, { each: true })
  presetsMinor?: number[]

  /** Switching it on with no range fills the currency's default. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  customAllowed?: boolean

  @ApiProperty({ required: false, type: 'integer', minimum: WHOLE_UNIT_MINOR, maximum: AMOUNT_MAX })
  @NotRequired()
  @IsInt()
  @Min(WHOLE_UNIT_MINOR)
  @Max(AMOUNT_MAX)
  @IsDivisibleBy(WHOLE_UNIT_MINOR)
  customMinMinor?: number

  @ApiProperty({ required: false, type: 'integer', minimum: WHOLE_UNIT_MINOR, maximum: AMOUNT_MAX })
  @NotRequired()
  @IsInt()
  @Min(WHOLE_UNIT_MINOR)
  @Max(AMOUNT_MAX)
  @IsDivisibleBy(WHOLE_UNIT_MINOR)
  customMaxMinor?: number

  /** Null: credit never expires. */
  @ApiProperty({
    required: false,
    type: 'integer',
    nullable: true,
    minimum: EXPIRY_MONTHS_MIN,
    maximum: EXPIRY_MONTHS_MAX,
  })
  @NotRequired()
  @ValidateIf((dto: PatchCreditSettingsDto) => dto.expiryMonths !== null)
  @IsInt()
  @Min(EXPIRY_MONTHS_MIN)
  @Max(EXPIRY_MONTHS_MAX)
  expiryMonths?: number | null

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  payoutAllowed?: boolean
}
