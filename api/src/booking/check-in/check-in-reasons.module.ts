import { Module } from '@nestjs/common'

import { SettlementModule } from '../../sales/settlement/settlement.module'
import { CHECK_IN_REASON_SOURCES, CheckInReasonSource } from './check-in-reasons.port'
import { CheckInReasonsService } from './check-in-reasons.service'
import { DocumentReasonSource } from './document-reason.source'
import { PaymentReasonSource } from './payment-reason.source'

/**
 * The ordered reason sources (check-in design §7.1) and the one evaluation over them, imported by `BookingModule` and
 * the cron module alike. This one factory is where every source is listed; benefit-cards adds its own here.
 */
@Module({
  imports: [SettlementModule],
  providers: [
    PaymentReasonSource,
    DocumentReasonSource,
    {
      provide: CHECK_IN_REASON_SOURCES,
      useFactory: (payment: PaymentReasonSource, document: DocumentReasonSource): CheckInReasonSource[] => [
        payment,
        document,
      ],
      inject: [PaymentReasonSource, DocumentReasonSource],
    },
    CheckInReasonsService,
  ],
  exports: [CHECK_IN_REASON_SOURCES, CheckInReasonsService],
})
export class CheckInReasonsModule {}
