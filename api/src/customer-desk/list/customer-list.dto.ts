import { ApiProperty } from '@nestjs/swagger'
import { IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator'

import { PaginatedQuery, Paginator } from '../../common/dto/paginator.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { HitGroupDto } from '../search/customer-search.dto'
import { CustomerStandingEnum } from '../search/customer-search.enum'
import { SEARCH_QUERY_MAX, SEARCH_QUERY_MIN } from '../search/search-query'

const LIST_PAGE_SIZE = 50
const LIST_PAGE_SIZE_MAX = 100

/**
 * `POST /customers/list` (a body, so no search text reaches a URL): every live profile by folded last name, first name
 * and id; `q` (2–100 characters, else 400 INVALID_SEARCH_QUERY) is the search without the 8-row cap; `groupId` keeps
 * the members valid today (the default group filters nothing; a foreign or unknown group answers 404).
 */
export class CustomerListQueryDto extends PaginatedQuery {
  @ApiProperty({ required: false, default: LIST_PAGE_SIZE, type: 'integer', minimum: 1, maximum: LIST_PAGE_SIZE_MAX })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIST_PAGE_SIZE_MAX)
  override pageSize = LIST_PAGE_SIZE

  @ApiProperty({ required: false, minLength: SEARCH_QUERY_MIN, maxLength: SEARCH_QUERY_MAX })
  @NotRequired()
  @IsString()
  q?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  groupId?: string
}

export class CustomerRowDto {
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

  @ApiProperty({ type: [HitGroupDto] })
  groups: HitGroupDto[]

  @ApiProperty({ type: 'integer' })
  owedMinor: number

  /** The credit balance (`SETTLEMENT.creditBalancesOf`). */
  @ApiProperty({ type: 'integer' })
  creditMinor: number

  @ApiProperty({ enum: CustomerStandingEnum, enumName: 'CustomerStanding', nullable: true })
  standing: CustomerStandingEnum | null

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  lastVisitDate: string | null

  /** Bookings ever confirmed. */
  @ApiProperty({ type: 'integer' })
  bookingCount: number
}

/** The list page (ADR-0022 envelope) plus `centreTotal`, every live profile of the centre ("4 812 zákazníků"). */
export class CustomerRowPage implements Paginator<CustomerRowDto> {
  @ApiProperty({ type: [CustomerRowDto] })
  data: CustomerRowDto[]

  @ApiProperty()
  pageSize: number

  @ApiProperty()
  pageNumber: number

  @ApiProperty()
  pageCount: number

  @ApiProperty()
  total: number

  @ApiProperty({ type: 'integer' })
  centreTotal: number
}
