import { Module } from '@nestjs/common'

import { OrdersService } from './orders/orders.service'
import { SettlementModule } from './settlement/settlement.module'

/**
 * Orders, lines and due parts (customer-booking design §2.3) and the settlement port (§7.1, ADR draft B). Outside
 * `src/sales/` only this module, `OrdersService` and the port and its module are reachable (depcruise
 * `sales-public-surface`); nothing here imports `src/booking/` (`sales-not-to-booking`).
 */
@Module({
  imports: [SettlementModule],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class SalesModule {}
