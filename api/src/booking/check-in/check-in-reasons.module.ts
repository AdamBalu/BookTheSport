import { Module } from '@nestjs/common'

import { CHECK_IN_REASON_SOURCES, CheckInReasonSource } from './check-in-reasons.port'

/**
 * The ordered reason sources (check-in design §7.1), imported by `BookingModule` and the cron module alike. Empty until
 * the payment and document sources land (check-in T2); this one factory is where every source is listed.
 */
@Module({
  providers: [{ provide: CHECK_IN_REASON_SOURCES, useFactory: (): CheckInReasonSource[] => [] }],
  exports: [CHECK_IN_REASON_SOURCES],
})
export class CheckInReasonsModule {}
