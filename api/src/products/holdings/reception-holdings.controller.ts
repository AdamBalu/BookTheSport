import { Controller, Get, Param, ParseUUIDPipe, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { CUSTOMER_PARAM, HOLDINGS_TAG, RECEPTION_CUSTOMER_HOLDINGS_PATH, RECEPTION_PATH, SHOP_PATH } from '../config'
import { HoldingsDto, ShopProductDto } from './holdings.dto'
import { HoldingsService } from './holdings.service'

/** PAS-3: what the desk sells, and what a customer holds on their card (passes design §7). */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(HOLDINGS_TAG)
@Controller(RECEPTION_PATH)
@UseInterceptors(NoStoreInterceptor)
export class ReceptionHoldingsController {
  constructor(private readonly holdingsService: HoldingsService) {}

  @Get(SHOP_PATH)
  @ApiOkResponse({ type: [ShopProductDto] })
  getShop(): Promise<ShopProductDto[]> {
    return this.holdingsService.getDeskShop()
  }

  @Get(RECEPTION_CUSTOMER_HOLDINGS_PATH)
  @ApiOkResponse({ type: HoldingsDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  getOfCustomer(@Param(CUSTOMER_PARAM, ParseUUIDPipe) customerId: string): Promise<HoldingsDto> {
    return this.holdingsService.getOfCustomer(customerId)
  }
}
