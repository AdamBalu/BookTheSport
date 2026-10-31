import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { PricingModule } from '../pricing/pricing.module'
import { SalesModule } from '../sales/sales.module'
import { SettlementModule } from '../sales/settlement/settlement.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ProductsController } from './catalogue/products.controller'
import { ProductsMapper } from './catalogue/products.mapper'
import { ProductsService } from './catalogue/products.service'
import { DiscountCodesController } from './discounts/discount-codes.controller'
import { DiscountCodesMapper } from './discounts/discount-codes.mapper'
import { DiscountCodesService } from './discounts/discount-codes.service'
import { HoldingsMapper } from './holdings/holdings.mapper'
import { HoldingsService } from './holdings/holdings.service'
import { MyHoldingsController } from './holdings/my-holdings.controller'
import { ReceptionHoldingsController } from './holdings/reception-holdings.controller'
import { ProductSalesService } from './sales/product-sales.service'

/**
 * Passes, memberships, gift vouchers and discount codes (passes design §8.1). Booking calls this module and keeps every
 * booking write; it reaches sales through the public surface, and never imports booking or payments.
 */
@Module({
  imports: [AuditModule, AuthModule, PricingModule, SalesModule, SettlementModule, TenancyModule],
  controllers: [ProductsController, DiscountCodesController, MyHoldingsController, ReceptionHoldingsController],
  providers: [
    ConfigScope,
    ProductsService,
    ProductsMapper,
    DiscountCodesService,
    DiscountCodesMapper,
    HoldingsService,
    HoldingsMapper,
    ProductSalesService,
  ],
  exports: [HoldingsService, ProductSalesService],
})
export class ProductsModule {}
