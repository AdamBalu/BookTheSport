import { ApiProperty } from '@nestjs/swagger'
import { IsString, Matches } from 'class-validator'

/** The year has no leading zero: the local-time conversions read the years 0–99 as 19xx. */
const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

/** A report's month in the centre's calendar; not after the current one (else 400 VALIDATION_FAILED, design §4.2). */
export class BenefitReportQuery {
  @ApiProperty({ example: '2026-10', pattern: MONTH.source })
  @IsString()
  @Matches(MONTH, { message: 'month must be a calendar month, YYYY-MM.' })
  month: string
}

/** The figures of one table row (design §2.7). */
class BenefitReportFiguresDto {
  /** Bookings with `cardsUsed > 0`: a two-court order is two visits. */
  @ApiProperty()
  visits: number

  @ApiProperty()
  cards: number

  @ApiProperty()
  noShows: number

  /** Σ what the visits left to pay. Billed, not collected: nothing records a collection before Payments. */
  @ApiProperty()
  remainderMinor: number
}

export class BenefitReportActivityDto extends BenefitReportFiguresDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty()
  name: string
}

export class BenefitReportProviderDto extends BenefitReportFiguresDto {
  @ApiProperty({ format: 'uuid' })
  providerId: string

  @ApiProperty()
  name: string

  @ApiProperty({ type: [BenefitReportActivityDto] })
  activities: BenefitReportActivityDto[]
}

/** BEN-5: one month per provider and activity. No customer data (ERD Choice 80). */
export class BenefitReportDto {
  @ApiProperty({ example: '2026-10' })
  month: string

  /** Uses with no confirmation on ended `confirmed_*` bookings: why the provider's statement may differ. */
  @ApiProperty()
  unresolved: number

  @ApiProperty({ type: [BenefitReportProviderDto] })
  providers: BenefitReportProviderDto[]
}
