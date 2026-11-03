import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { CompanyModule } from '../centre/company/company.module'
import { AppConfigModule } from '../config/app-config.module'
import { CustomerModule } from '../customer/customer.module'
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
import { EntriesController } from './entries/entries.controller'
import { EntriesMapper } from './entries/entries.mapper'
import { EntriesService } from './entries/entries.service'
import { HoldingVoids } from './holdings/holding-voids.service'
import { HoldingsMapper } from './holdings/holdings.mapper'
import { HoldingsService } from './holdings/holdings.service'
import { MyHoldingsController } from './holdings/my-holdings.controller'
import { PassDeskService } from './holdings/pass-desk.service'
import { ReceptionHoldingsController } from './holdings/reception-holdings.controller'
import { ReceptionPassesController } from './holdings/reception-passes.controller'
import { PassUsesService } from './passes/pass-uses.service'
import { ProductSalesService } from './sales/product-sales.service'
import { ProductsTenders } from './tenders/products-tenders.service'
import { VoucherFilesService } from './vouchers/voucher-files.service'
import { VoucherIssuer } from './vouchers/voucher-issuer.service'
import { VoucherSpendService } from './vouchers/voucher-spend'

/**
 * Passes, memberships, gift vouchers and discount codes (passes design §8.1). Booking calls this module and keeps every
 * booking write; it reaches sales through the public surface, and never imports booking or payments.
 */
@Module({
  imports: [
    AppConfigModule,
    AuditModule,
    AuthModule,
    CompanyModule,
    CustomerModule,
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
    ReceptionPassesController,
    EntriesController,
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
    HoldingVoids,
    ProductSalesService,
    CodeAttemptsService,
    CodeGate,
    CodesService,
    VoucherFilesService,
    VoucherIssuer,
    PassDeskService,
    EntriesService,
    EntriesMapper,
    PassUsesService,
    ProductsTenders,
    VoucherSpendService,
  ],
  exports: [
    HoldingsService,
    HoldingVoids,
    ProductSalesService,
    CodeAttemptsService,
    CodeGate,
    VoucherIssuer,
    ProductsTenders,
    VoucherSpendService,
  ],
})
export class ProductsModule {}
