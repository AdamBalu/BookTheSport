import { Module } from '@nestjs/common'

import { BenefitReasonSource } from '../../benefit-cards/desk/benefit-reason.source'
import { SettlementModule } from '../../sales/settlement/settlement.module'
import { CHECK_IN_REASON_SOURCES, CheckInReasonSource } from './check-in-reasons.port'
import { CheckInReasonsService } from './check-in-reasons.service'
import { DocumentReasonSource } from './document-reason.source'
import { PaymentReasonSource } from './payment-reason.source'

/**
 * The ordered reason sources (check-in design §7.1) and the one evaluation over them, imported by `BookingModule` and
 * the cron module alike. This one factory is where every source is listed; the cards come first, as the panel shows
 * them (benefit-cards G-B9).
 */
@Module({
  imports: [SettlementModule],
  providers: [
    BenefitReasonSource,
    PaymentReasonSource,
    DocumentReasonSource,
    {
      provide: CHECK_IN_REASON_SOURCES,
      useFactory: (
        benefit: BenefitReasonSource,
        payment: PaymentReasonSource,
        document: DocumentReasonSource,
      ): CheckInReasonSource[] => [benefit, payment, document],
      inject: [BenefitReasonSource, PaymentReasonSource, DocumentReasonSource],
    },
    CheckInReasonsService,
  ],
  exports: [CHECK_IN_REASON_SOURCES, CheckInReasonsService],
})
export class CheckInReasonsModule {}
