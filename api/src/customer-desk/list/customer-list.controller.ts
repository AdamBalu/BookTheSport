import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common'
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMERS_TAG } from '../../customer/config'
import { Needs } from '../../tenancy/needs.decorator'
import { createPaginatedDto } from '../../utils/paginator.utils'
import { CUSTOMER_DESK_TAG, LIST_PATH } from '../config'
import { CustomerListQueryDto, CustomerRowPage } from './customer-list.dto'
import { CustomerListService } from './customer-list.service'

/** CUS-6 "Celý seznam": POST with a body, so no search text reaches a URL (architect's call 1). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(CUSTOMER_DESK_TAG)
@Needs.core()
@Controller(CUSTOMERS_TAG)
// The answer carries customers' contact data (customers design §4.1: no customer data in a cache).
@UseInterceptors(NoStoreInterceptor)
export class CustomerListController {
  constructor(private readonly list: CustomerListService) {}

  @Access.staff(StaffRoleEnum.RECEPTION, { support: true })
  @Post(LIST_PATH)
  @ApiOkResponse({ type: CustomerRowPage })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @HttpCode(200)
  async getAll(@Body() body: CustomerListQueryDto): Promise<CustomerRowPage> {
    const { data, total, centreTotal } = await this.list.getAll(body)
    return { ...createPaginatedDto(data, body.pageSize, body.pageNumber, total), centreTotal }
  }
}
