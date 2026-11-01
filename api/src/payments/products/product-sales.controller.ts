import { Body, Controller, HttpCode, Ip, Post, UseInterceptors } from '@nestjs/common'
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger'

import { Access } from '../../auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { ErrorDto } from '../../common/dto/error.dto'
import { NoStoreInterceptor } from '../../common/interceptors/no-store.interceptor'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { ME_PATH, MY_PRODUCT_ORDERS_PATH, PAYMENTS_TAG, RECEPTION_PRODUCT_SALES_PATH } from '../config'
import { ProductOrdersService } from './product-orders.service'
import { ProductOrderReqDto, ProductOrderStartDto, ProductSaleDto, RecordProductSaleDto } from './product-sales.dto'
import { DeskProductSalesService } from './product-sales.service'

/** Buying online (passes design §8.3): no request transaction, as the gateway is called with no connection held. */
@Access.signedIn()
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Controller(ME_PATH)
export class MyProductOrdersController {
  constructor(private readonly productOrders: ProductOrdersService) {}

  @Post(MY_PRODUCT_ORDERS_PATH)
  @ManualTenantTransaction()
  @ApiCreatedResponse({ type: ProductOrderStartDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @ApiBadGatewayResponse({ type: ErrorDto })
  @HttpCode(201)
  start(@Body() body: ProductOrderReqDto): Promise<ProductOrderStartDto> {
    return this.productOrders.start(body)
  }
}

/** CUS-3: selling from the customer card (passes design §8.3). The route joins a holding and money, so it lives here. */
@Access.staff(StaffRoleEnum.RECEPTION)
@ApiTags(PAYMENTS_TAG)
@UseInterceptors(NoStoreInterceptor)
@Controller(RECEPTION_PRODUCT_SALES_PATH)
export class ProductSalesController {
  constructor(private readonly productSales: DeskProductSalesService) {}

  // Manual: a voucher's code is born with its PDF after the sale has committed (passes design §8.3).
  @ManualTenantTransaction()
  @Post()
  @ApiCreatedResponse({ type: ProductSaleDto })
  @ApiBadRequestResponse({ type: ErrorDto })
  @ApiNotFoundResponse({ type: ErrorDto })
  @ApiConflictResponse({ type: ErrorDto })
  @HttpCode(201)
  sell(@Body() body: RecordProductSaleDto, @Ip() ip: string): Promise<ProductSaleDto> {
    return this.productSales.sell(body, ip)
  }
}
