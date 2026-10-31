import { Injectable } from '@nestjs/common'

import { Payment, Tender } from '../../../generated/prisma'
import { PaidPayment, PaymentPostingService } from '../payments/payment-posting.service'
import type { TenantTx } from '../settlement/settlement.port'
import { CreditService } from './credit.service'

type CreditSpend = Omit<PaidPayment, 'tender' | 'roundingMinor' | 'tenderedMinor'>

/**
 * Credit drawn: a `Payment` with `Tender.credit` (credit design §2.1, §2.4), so its parts, replay key, refund walk and
 * receipt are the existing ones. How much may be drawn is its caller's rule; that the money is there is decided here,
 * under the one lock. The caller locked its orders first (§6), then runs `syncPaid` and issues the receipt, because the
 * bookings and the number series stand after the credit account in the lock order.
 */
@Injectable()
export class CreditSpendService {
  constructor(
    private readonly credit: CreditService,
    private readonly posting: PaymentPostingService,
  ) {}

  async spend(tx: TenantTx, input: CreditSpend): Promise<Payment> {
    await this.credit.lockAtLeast(tx, input.profileId, input.amountMinor, input.paidAt)
    return this.posting.recordPaid(tx, { ...input, tender: Tender.credit, roundingMinor: 0, tenderedMinor: null })
  }
}
