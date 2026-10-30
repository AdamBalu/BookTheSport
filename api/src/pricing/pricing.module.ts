import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { CatalogueModule } from '../catalogue/catalogue.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'

/**
 * Customer groups and memberships, price lists with rows, cells and surcharges, the pure quote engine and the quotes
 * (pricing: PRC-1–PRC-10, XC-8, XC-26). T1 lands the skeleton: the schema, the default group of every centre and the
 * shared configuration lock; customer groups (T2), the engine and quotes (T3), price lists (T4) and the preview (T5)
 * add their controllers and providers here. `CatalogueModule` supplies `AvailabilityService` (public holidays).
 */
@Module({
  imports: [AuditModule, AuthModule, CatalogueModule, TenancyModule],
  providers: [ConfigScope],
})
export class PricingModule {}
