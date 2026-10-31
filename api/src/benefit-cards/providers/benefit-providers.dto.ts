import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsInt, Max, Min, ValidateIf } from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'

/** Benefit-cards design §3.2 (the `benefit_provider_mark` and `benefit_coverage_minutes` CHECKs) and §4.2. */
const NAME_MIN = 1
const NAME_MAX = 80
const MARK_MIN = 1
const MARK_MAX = 3
const MINUTES_PER_CARD_MIN = 1
const MINUTES_PER_CARD_MAX = 480

export class BenefitCoverageDto {
  @ApiProperty()
  activityId: string

  @ApiProperty()
  minutesPerCard: number
}

export class BenefitProviderDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  /** The calendar mark, raw text as well. */
  @ApiProperty()
  mark: string

  @ApiProperty()
  enabled: boolean

  /** One entry per live activity the scheme covers, in the activities' order; no entry: not covered. */
  @ApiProperty({ type: [BenefitCoverageDto] })
  coverage: BenefitCoverageDto[]
}

export class BenefitActivityDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  name: string
}

/** `GET /benefit-providers`: the admin screen's one read (BEN-1). */
export class BenefitProvidersDto {
  /** Oldest first. */
  @ApiProperty({ type: [BenefitProviderDto] })
  providers: BenefitProviderDto[]

  /** The live activities, in sort order. */
  @ApiProperty({ type: [BenefitActivityDto] })
  activities: BenefitActivityDto[]

  /** The check-in mode is `off`: no provider can be enabled (design §2.6). */
  @ApiProperty()
  checkInOff: boolean
}

export class CreateBenefitProviderDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @PlainName(NAME_MIN, NAME_MAX)
  name: string

  @ApiProperty({ minLength: MARK_MIN, maxLength: MARK_MAX })
  @PlainName(MARK_MIN, MARK_MAX)
  mark: string
}

/** One field per autosave; an omitted field stays. At least one field. */
export class UpdateBenefitProviderDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @PlainName(NAME_MIN, NAME_MAX)
  name?: string

  @ApiProperty({ required: false, minLength: MARK_MIN, maxLength: MARK_MAX })
  @NotRequired()
  @PlainName(MARK_MIN, MARK_MAX)
  mark?: string

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  enabled?: boolean
}

export class SetCoverageDto {
  /** null removes the row: the scheme no longer covers the activity. */
  @ApiProperty({ type: Number, nullable: true, minimum: MINUTES_PER_CARD_MIN, maximum: MINUTES_PER_CARD_MAX })
  @ValidateIf((dto: SetCoverageDto) => dto.minutesPerCard !== null)
  @IsInt()
  @Min(MINUTES_PER_CARD_MIN)
  @Max(MINUTES_PER_CARD_MAX)
  minutesPerCard: number | null
}
