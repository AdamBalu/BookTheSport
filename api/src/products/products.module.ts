import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ProductsController } from './catalogue/products.controller'
import { ProductsMapper } from './catalogue/products.mapper'
import { ProductsService } from './catalogue/products.service'
import { DiscountCodesController } from './discounts/discount-codes.controller'
import { DiscountCodesMapper } from './discounts/discount-codes.mapper'
import { DiscountCodesService } from './discounts/discount-codes.service'

/**
 * Passes, memberships, gift vouchers and discount codes (passes design §8.1). Booking calls this module and keeps every
 * booking write; it reaches sales through the public surface, and never imports booking or payments.
 */
@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  controllers: [ProductsController, DiscountCodesController],
  providers: [ConfigScope, ProductsService, ProductsMapper, DiscountCodesService, DiscountCodesMapper],
})
export class ProductsModule {}
