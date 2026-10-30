import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { CatalogueModule } from '../catalogue/catalogue.module'
import { LoggingModule } from '../logging/logging.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { CustomerGroupsController } from './customer-groups/customer-groups.controller'
import { CustomerGroupsMapper } from './customer-groups/customer-groups.mapper'
import { CustomerGroupsService } from './customer-groups/customer-groups.service'
import { GroupMembershipsService } from './customer-groups/group-memberships.service'
import { PriceListsController } from './price-lists/price-lists.controller'
import { PriceListsMapper } from './price-lists/price-lists.mapper'
import { PriceListsService } from './price-lists/price-lists.service'
import { PricePreviewMapper } from './price-lists/price-preview.mapper'
import { PricePreviewService } from './price-lists/price-preview.service'
import { PricingScope } from './pricing-scope'
import { PricingConfigLoader } from './quotes/pricing-config.loader'
import { PricingQuoteService } from './quotes/pricing-quote.service'
import { QuotesController } from './quotes/quotes.controller'
import { QuotesMapper } from './quotes/quotes.mapper'

/**
 * Customer groups and memberships, price lists with rows, cells and surcharges, the pure quote engine and the quotes
 * (pricing: PRC-1–PRC-10, XC-8, XC-26). T1 lands the skeleton: the schema, the default group of every centre and the
 * shared configuration lock; customer groups (T2), the engine and quotes (T3), price lists (T4) and the preview (T5)
 * add their controllers and providers here. `CatalogueModule` supplies `AvailabilityService` (public holidays).
 */
@Module({
  imports: [AuditModule, AuthModule, CatalogueModule, LoggingModule, TenancyModule],
  controllers: [CustomerGroupsController, QuotesController, PriceListsController],
  providers: [
    ConfigScope,
    PricingScope,
    CustomerGroupsService,
    CustomerGroupsMapper,
    GroupMembershipsService,
    PricingConfigLoader,
    PricingQuoteService,
    QuotesMapper,
    PriceListsService,
    PriceListsMapper,
    PricePreviewService,
    PricePreviewMapper,
  ],
  exports: [PricingQuoteService, GroupMembershipsService],
})
export class PricingModule {}
