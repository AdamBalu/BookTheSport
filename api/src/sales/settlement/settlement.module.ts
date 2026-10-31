import { Global, Module } from '@nestjs/common'

import { AuditModule } from '../../audit/audit.module'
import { AuthModule } from '../../auth/auth.module'
import { BillingModule } from '../billing/billing.module'
import { CreditService } from '../credit/credit.service'
import { CreditTopUpsService } from '../credit/credit-top-ups.service'
import { LedgerService } from '../ledger/ledger.service'
import { RefundWriter } from '../refunds/refund-writer.service'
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
  providers: [
    LedgerService,
    RefundWriter,
    RefundsService,
    CreditService,
    CreditTopUpsService,
    { provide: SETTLEMENT, useClass: LedgerSettlement },
  ],
  exports: [LedgerService, RefundsService, CreditService, CreditTopUpsService, SETTLEMENT],
})
export class SettlementModule {}
