import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { DocumentsModule } from '../documents/documents.module'
import { LoggingModule } from '../logging/logging.module'
import { PricingModule } from '../pricing/pricing.module'
import { SalesModule } from '../sales/sales.module'
import { SettlementModule } from '../sales/settlement/settlement.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { ProductsController } from './catalogue/products.controller'
import { ProductsMapper } from './catalogue/products.mapper'
import { ProductsService } from './catalogue/products.service'
import { CodeAttemptsService } from './codes/code-attempts.service'
import { CodeGate } from './codes/code-gate.service'
import { CodesController } from './codes/codes.controller'
import { CodesService } from './codes/codes.service'
import { DiscountCodesController } from './discounts/discount-codes.controller'
import { DiscountCodesMapper } from './discounts/discount-codes.mapper'
import { DiscountCodesService } from './discounts/discount-codes.service'
import { HoldingsMapper } from './holdings/holdings.mapper'
import { HoldingsService } from './holdings/holdings.service'
import { MyHoldingsController } from './holdings/my-holdings.controller'
import { ReceptionHoldingsController } from './holdings/reception-holdings.controller'
import { ProductSalesService } from './sales/product-sales.service'
import { VoucherFilesService } from './vouchers/voucher-files.service'
import { VoucherIssuer } from './vouchers/voucher-issuer.service'

/**
 * Passes, memberships, gift vouchers and discount codes (passes design §8.1). Booking calls this module and keeps every
 * booking write; it reaches sales through the public surface, and never imports booking or payments.
 */
@Module({
  imports: [
    AuditModule,
    AuthModule,
    DocumentsModule,
    LoggingModule,
    PricingModule,
    SalesModule,
    SettlementModule,
    TenancyModule,
  ],
  controllers: [
    ProductsController,
    DiscountCodesController,
    MyHoldingsController,
    ReceptionHoldingsController,
    CodesController,
  ],
  providers: [
    ConfigScope,
    ProductsService,
    ProductsMapper,
    DiscountCodesService,
    DiscountCodesMapper,
    HoldingsService,
    HoldingsMapper,
    ProductSalesService,
    CodeAttemptsService,
    CodeGate,
    CodesService,
    VoucherFilesService,
    VoucherIssuer,
  ],
  exports: [HoldingsService, ProductSalesService, CodeAttemptsService, CodeGate, VoucherIssuer],
})
export class ProductsModule {}
