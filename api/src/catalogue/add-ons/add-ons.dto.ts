import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsEnum, IsInt, Max, Min } from 'class-validator'

import { IncludeArchivedQuery } from '../../common/dto/include-archived.dto'
import { IsNumberOrNull } from '../../common/validation/is-number-or-null.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CatalogueName, NAME_MAX, NAME_MIN } from '../catalogue-item.dto'
import { ChargeUnitEnum } from './add-ons.enum'

/** The `catalogue_add_on_price` CHECK: up to 100 000 in the centre currency (NFR-9), in minor units. */
const PRICE_MAX = 10_000_000

export class AddOnQueryDto extends IncludeArchivedQuery {}

export class AddOnDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  activityId: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  /** In minor units of the centre currency. */
  @ApiProperty()
  priceMinor: number

  @ApiProperty({ enum: ChargeUnitEnum, enumName: 'ChargeUnit' })
  unit: ChargeUnitEnum

  /** On: "Online i na recepci"; off: "Jen na recepci". */
  @ApiProperty()
  onlineEnabled: boolean

  /** In basis points, one of the currency's curated rates; null = the rate of the list pricing the booking (ADR-0046). */
  @ApiProperty({ type: 'integer', nullable: true })
  vatRateBp: number | null

  @ApiProperty({ type: Date, nullable: true })
  archivedAt: Date | null
}

export class CreateAddOnDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @CatalogueName()
  name: string

  @ApiProperty({ minimum: 0, maximum: PRICE_MAX })
  @IsInt()
  @Min(0)
  @Max(PRICE_MAX)
  priceMinor: number

  @ApiProperty({ enum: ChargeUnitEnum, enumName: 'ChargeUnit' })
  @IsEnum(ChargeUnitEnum)
  unit: ChargeUnitEnum

  @ApiProperty()
  @IsBoolean()
  onlineEnabled: boolean

  /** Checked against the currency's rates by the service: 400 INVALID_VAT_RATE. Absent = null, the list's rate. */
  @ApiProperty({ required: false, type: 'integer', nullable: true })
  @NotRequired()
  @IsNumberOrNull()
  vatRateBp?: number | null
}

export class UpdateAddOnDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @CatalogueName()
  name?: string

  @ApiProperty({ required: false, minimum: 0, maximum: PRICE_MAX })
  @NotRequired()
  @IsInt()
  @Min(0)
  @Max(PRICE_MAX)
  priceMinor?: number

  @ApiProperty({ required: false, enum: ChargeUnitEnum, enumName: 'ChargeUnit' })
  @NotRequired()
  @IsEnum(ChargeUnitEnum)
  unit?: ChargeUnitEnum

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  onlineEnabled?: boolean

  /** Checked against the currency's rates by the service: 400 INVALID_VAT_RATE. null = the list's rate. */
  @ApiProperty({ required: false, type: 'integer', nullable: true })
  @NotRequired()
  @IsNumberOrNull()
  vatRateBp?: number | null
}
