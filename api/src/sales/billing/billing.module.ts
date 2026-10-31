import { Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { ConfigScope } from '../../tenancy/config-scope'
import { TenancyModule } from '../../tenancy/tenancy.module'
import { BillingService } from './billing.service'
import { NumberSeriesService } from './number-series.service'

/**
 * The centre's documents and their number series. Its own module because a refund writes its credit note: the settlement
 * binding needs it, and `SalesModule` imports the settlement.
 */
@Module({
  imports: [AuditModule, AuthModule, TenancyModule],
  providers: [ConfigScope, NumberSeriesService, BillingService],
  exports: [NumberSeriesService, BillingService],
})
export class BillingModule {}
