import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsInt, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator'

import { IncludeArchivedFlag } from '../../common/dto/include-archived.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { DiscountKindEnum } from './discount-codes.enum'

/** Passes design §7: the bounds of a code's fields. Percent is in basis points, up to 100 %. */
export const PERCENT_MAX = 10_000
const VALUE_MAX = 10_000_000
const USES_MAX = 1_000_000
const PREFIX = /^[A-Z0-9]{1,8}$/

/** Absent = untouched, `null` = no limit; any other value must pass the rest. */
const WhenGiven = () => ValidateIf((_dto, value) => value !== undefined && value !== null)

export class DiscountCodeQueryDto {
  @IncludeArchivedFlag()
  includeArchived?: boolean
}

export class DiscountCodeDto {
  @ApiProperty()
  id: string

  /** Generated, never typed (VOU-3). */
  @ApiProperty()
  code: string

  @ApiProperty({ enum: DiscountKindEnum, enumName: 'DiscountKind' })
  kind: DiscountKindEnum

  /** Basis points for `percent`, minor units for `amount`. */
  @ApiProperty()
  value: number

  /** null: every activity. */
  @ApiProperty({ type: String, nullable: true })
  activityId: string | null

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validFrom: string | null

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validTo: string | null

  @ApiProperty({ type: Number, nullable: true })
  maxUses: number | null

  @ApiProperty()
  usedCount: number

  @ApiProperty({ type: Number, nullable: true })
  maxUsesPerCustomer: number | null

  @ApiProperty({ type: Date, nullable: true })
  archivedAt: Date | null
}

/** The string is the server's: only the prefix is typed. Percent 1–10000 is the service's check (400 VALIDATION_FAILED). */
export class CreateDiscountCodeDto {
  @ApiProperty({ required: false, pattern: PREFIX.source })
  @NotRequired()
  @Matches(PREFIX)
  prefix?: string

  @ApiProperty({ enum: DiscountKindEnum, enumName: 'DiscountKind' })
  @IsEnum(DiscountKindEnum)
  kind: DiscountKindEnum

  @ApiProperty({ minimum: 1, maximum: VALUE_MAX })
  @IsInt()
  @Min(1)
  @Max(VALUE_MAX)
  value: number

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  activityId?: string

  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validFrom?: string

  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validTo?: string

  @ApiProperty({ required: false, minimum: 1, maximum: USES_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(USES_MAX)
  maxUses?: number

  @ApiProperty({ required: false, minimum: 1, maximum: USES_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(USES_MAX)
  maxUsesPerCustomer?: number
}

/** What can change once a code is out, archived or not (G-V3). */
export class UpdateDiscountCodeDto {
  @ApiProperty({ required: false, type: String, format: 'date', nullable: true })
  @WhenGiven()
  @IsLocalDate()
  validTo?: string | null

  @ApiProperty({ required: false, type: Number, minimum: 1, maximum: USES_MAX, nullable: true })
  @WhenGiven()
  @IsInt()
  @Min(1)
  @Max(USES_MAX)
  maxUses?: number | null
}
