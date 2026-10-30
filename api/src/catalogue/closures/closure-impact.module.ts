import { Global, Module } from '@nestjs/common'

import { CLOSURE_IMPACT } from './closure-impact.port'
import { NoBookingsClosureImpact } from './no-bookings-closure-impact'

/**
 * The one binding of the RES-7 port (ADR-0038 draft). Customer-booking swaps `useClass` for its implementation here and
 * nowhere else; nothing under `src/booking` imports this module, so no cycle arises.
 */
@Global()
@Module({
  providers: [{ provide: CLOSURE_IMPACT, useClass: NoBookingsClosureImpact }],
  exports: [CLOSURE_IMPACT],
})
export class ClosureImpactModule {}
