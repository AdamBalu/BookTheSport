import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { CUSTOMER_DESK_TAG, SEARCH_PATH } from '../config'
import { CustomerSearchDto, CustomerSearchResultDto } from './customer-search.dto'
import { CustomerSearchService } from './customer-search.service'

/** CUS-1, CUS-6: the desk's one search box. A read, but POST: the query never travels in a URL (architect's call 1). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
// The answer carries customers' contact data (customers design §4.1: no customer data in a cache).
@UseInterceptors(NoStoreInterceptor)
export class CustomerSearchController {
  constructor(private readonly search: CustomerSearchService) {}

  @Access.staff(StaffRoleEnum.RECEPTION, { support: true })
  @Post(SEARCH_PATH)
  @ApiOkResponse({ type: CustomerSearchResultDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @HttpCode(200)
  find(@Body() body: CustomerSearchDto): Promise<CustomerSearchResultDto> {
    return this.search.search(body)
  }
}
