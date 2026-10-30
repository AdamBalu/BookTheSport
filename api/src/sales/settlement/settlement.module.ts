import { Global, Module } from '@nestjs/common'

import { InterimSettlement } from './interim-settlement'
import { SETTLEMENT } from './settlement.port'

/**
 * The one binding of the settlement port (customer-booking design §7.1, ADR draft B). The card that lands the ledger
 * core swaps `useClass` here and nowhere else. Global: bookings, the cron sweep and later money cards inject it.
 */
@Global()
@Module({
  providers: [{ provide: SETTLEMENT, useClass: InterimSettlement }],
  exports: [SETTLEMENT],
})
export class SettlementModule {}
