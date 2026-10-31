import { Global, Module } from '@nestjs/common'

import { AuthModule } from '../../auth/auth.module'
import { LedgerService } from '../ledger/ledger.service'
import { LedgerSettlement } from './ledger-settlement'
import { SETTLEMENT } from './settlement.port'

/**
 * The one binding of the settlement port (customer-booking design §7.1, ADR-0005) and the ledger core behind it (payments
 * design §7.1). Global: bookings, the cron sweep and the money cards inject them.
 */
@Global()
@Module({
  imports: [AuthModule],
  providers: [LedgerService, { provide: SETTLEMENT, useClass: LedgerSettlement }],
  exports: [LedgerService, SETTLEMENT],
})
export class SettlementModule {}
