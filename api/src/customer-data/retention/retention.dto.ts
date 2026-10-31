import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, Max, Min } from 'class-validator'

/** GDPR-2 (design §2.6), and the hand-SQL CHECK `centre_settings_anonymise_range`. */
const MIN_MONTHS = 12
const MAX_MONTHS = 120

/** `PUT /customer-data/retention`. */
export class SaveRetentionDto {
  @ApiProperty({ type: 'integer', minimum: MIN_MONTHS, maximum: MAX_MONTHS })
  @IsInt()
  @Min(MIN_MONTHS)
  @Max(MAX_MONTHS)
  anonymiseAfterMonths: number
}

/** `GET /customer-data/retention/impact`. */
export class RetentionImpactQuery {
  @ApiProperty({ type: 'integer', minimum: MIN_MONTHS, maximum: MAX_MONTHS })
  @Type(() => Number)
  @IsInt()
  @Min(MIN_MONTHS)
  @Max(MAX_MONTHS)
  months: number
}

export class RetentionDto {
  @ApiProperty({ type: 'integer', minimum: MIN_MONTHS, maximum: MAX_MONTHS })
  anonymiseAfterMonths: number

  /** Customers the next run would anonymise at this period. */
  @ApiProperty({ type: 'integer' })
  nextRunCount: number
}

/** What a period would do: a shorter value with `affected > 0` asks first, on the screen (design §2.6). */
export class RetentionImpactDto {
  @ApiProperty({ type: 'integer' })
  months: number

  @ApiProperty({ type: 'integer' })
  affected: number
}
