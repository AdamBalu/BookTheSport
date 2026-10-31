import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { NumberSeriesService } from './billing/number-series.service'
import { OrdersService } from './orders/orders.service'
import { SettlementModule } from './settlement/settlement.module'

/**
 * Orders, lines and due parts (customer-booking design §2.3) and the settlement port (§7.1, ADR draft B). Outside
 * `src/sales/` only this module, `OrdersService` and the port and its module are reachable (depcruise
 * `sales-public-surface`); nothing here imports `src/booking/` (`sales-not-to-booking`).
 */
@Module({
  imports: [AuditModule, AuthModule, SettlementModule, TenancyModule],
  providers: [ConfigScope, OrdersService, NumberSeriesService],
  exports: [OrdersService, NumberSeriesService],
})
export class SalesModule {}
