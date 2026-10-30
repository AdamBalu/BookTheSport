import { Global, Module } from '@nestjs/common'

import { BookingClosureImpact } from '../../booking/closure-impact/booking-closure-impact'
import { CLOSURE_IMPACT } from './closure-impact.port'

/**
 * The one binding of the RES-7 port (ADR-0038 draft): customer-booking's implementation, swapped in here and nowhere
 * else. Only its class file is imported, never a booking module, so no cycle arises.
 */
@Global()
@Module({
  providers: [{ provide: CLOSURE_IMPACT, useClass: BookingClosureImpact }],
  exports: [CLOSURE_IMPACT],
})
export class ClosureImpactModule {}
