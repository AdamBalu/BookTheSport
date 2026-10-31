import { Global, Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { BillingModule } from '../billing/billing.module'
import { LedgerService } from '../ledger/ledger.service'
import { RefundsService } from '../refunds/refunds.service'
import { LedgerSettlement } from './ledger-settlement'
import { SETTLEMENT } from './settlement.port'

/**
 * The one binding of the settlement port (customer-booking design §7.1, ADR-0005) and the ledger core behind it (payments
 * design §7.1). Global: bookings, the cron sweep and the money cards inject them.
 */
@Global()
@Module({
  imports: [AuditModule, AuthModule, BillingModule],
  providers: [LedgerService, RefundsService, { provide: SETTLEMENT, useClass: LedgerSettlement }],
  exports: [LedgerService, RefundsService, SETTLEMENT],
})
export class SettlementModule {}
