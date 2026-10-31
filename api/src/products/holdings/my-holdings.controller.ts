import { Controller, Get, UseInterceptors } from '@nestjs/common'
import { ApiConflictResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { HOLDINGS_PATH, HOLDINGS_TAG, ME_PATH, SHOP_PATH } from '../config'
import { HoldingsDto, ShopProductDto } from './holdings.dto'
import { HoldingsService } from './holdings.service'

/** PAS-3, MEM-1, VOU-1: what the signed-in customer holds and can buy (passes design §7). Always their own (XC-3). */
@Access.signedIn()
@ApiTags(HOLDINGS_TAG)
@Controller(ME_PATH)
@UseInterceptors(NoStoreInterceptor)
export class MyHoldingsController {
  constructor(private readonly holdingsService: HoldingsService) {}

  @Get(SHOP_PATH)
  @ApiOkResponse({ type: [ShopProductDto] })
  @ApiConflictResponse({ type: ErrorDto })
  getShop(): Promise<ShopProductDto[]> {
    return this.holdingsService.getShop()
  }

  @Get(HOLDINGS_PATH)
  @ApiOkResponse({ type: HoldingsDto })
  @ApiConflictResponse({ type: ErrorDto })
  getMine(): Promise<HoldingsDto> {
    return this.holdingsService.getMine()
  }
}
