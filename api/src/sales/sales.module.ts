import { Module } from '@nestjs/common'

import { AuditModule } from '../audit/audit.module'
import { AuthModule } from '../auth/auth.module'
import { ConfigScope } from '../tenancy/config-scope'
import { TenancyModule } from '../tenancy/tenancy.module'
import { BillingService } from './billing/billing.service'
import { NumberSeriesService } from './billing/number-series.service'
import { CreditService } from './credit/credit.service'
import { OrdersService } from './orders/orders.service'
import { PaymentPostingService } from './payments/payment-posting.service'
import { SettlementModule } from './settlement/settlement.module'

/**
 * Orders, lines and due parts (customer-booking design §2.3), the settlement port (§7.1) and the ledger behind it (payments
 * design §2.1). Outside `src/sales/` only this module, `OrdersService`, the port and its module, `LedgerService`, the
 * pure cash rounding, the number series, the documents, the payment posting and credit are reachable (depcruise `sales-public-surface`, `ledger-private`); nothing here imports
 * `src/booking/` (`sales-not-to-booking`).
 */
@Module({
  imports: [AuditModule, AuthModule, SettlementModule, TenancyModule],
  providers: [ConfigScope, OrdersService, NumberSeriesService, BillingService, PaymentPostingService, CreditService],
  exports: [OrdersService, NumberSeriesService, BillingService, PaymentPostingService, CreditService],
})
export class SalesModule {}
