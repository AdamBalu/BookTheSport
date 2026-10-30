import { ApiProperty } from '@nestjs/swagger'
import { IsInt, IsString, Max, Min } from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'
import { CustomerStandingEnum, DeskJoinRuleEnum, MatchedByEnum } from './customer-search.enum'
import { SEARCH_QUERY_MAX, SEARCH_QUERY_MIN } from './search-query'

/** CUS-6: at most 8 hits, then "upřesněte hledání" and the full list. */
export const SEARCH_LIMIT_MAX = 8

/**
 * `POST /customers/search`: the query travels in the body, never in a URL (architect's call 1). `q` is 2–100 characters
 * after trimming, at most 4 words (else 400 INVALID_SEARCH_QUERY).
 */
export class CustomerSearchDto {
  @ApiProperty({ minLength: SEARCH_QUERY_MIN, maxLength: SEARCH_QUERY_MAX })
  @IsString()
  q: string

  @ApiProperty({ required: false, default: SEARCH_LIMIT_MAX, type: 'integer', minimum: 1, maximum: SEARCH_LIMIT_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(SEARCH_LIMIT_MAX)
  limit?: number
}

/** A group membership valid today, as a badge on a hit or a row. */
export class HitGroupDto {
  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty()
  name: string

  @ApiProperty({ enum: DeskJoinRuleEnum, enumName: 'GroupJoinRule' })
  joinRule: DeskJoinRuleEnum

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validUntil: string | null
}

/** The customer's next active booking from now to the end of tomorrow (centre-local date and minute). */
export class HitNextBookingDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty()
  activityName: string

  @ApiProperty()
  resourceName: string
}

export class CustomerHitDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  customerNumber: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty({ type: String, nullable: true })
  email: string | null

  @ApiProperty()
  hasAccount: boolean

  @ApiProperty({ enum: MatchedByEnum, enumName: 'CustomerMatchedBy' })
  matchedBy: MatchedByEnum

  /** Tier 0: an exact phone, e-mail, customer number or QR code. */
  @ApiProperty()
  exact: boolean

  /** At most 3, by the groups' sort order. */
  @ApiProperty({ type: [HitGroupDto] })
  groups: HitGroupDto[]

  /** Minor units past due; 0 = nothing owed. */
  @ApiProperty({ type: 'integer' })
  owedMinor: number

  @ApiProperty({ type: HitNextBookingDto, nullable: true })
  nextBooking: HitNextBookingDto | null

  @ApiProperty({ enum: CustomerStandingEnum, enumName: 'CustomerStanding', nullable: true })
  standing: CustomerStandingEnum | null
}

export class CustomerSearchResultDto {
  /** Every live match, not only the hits returned. */
  @ApiProperty({ type: 'integer' })
  total: number

  @ApiProperty({ type: [CustomerHitDto] })
  items: CustomerHitDto[]
}
