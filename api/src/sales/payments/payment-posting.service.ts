import { Injectable } from '@nestjs/common'

import { PaymentStatus, Tender } from '../../../generated/prisma'
import { LedgerService } from '../ledger/ledger.service'
import { LedgerActor, paymentEntries, tenderPosting } from '../ledger/posting'
import { TenantTx } from '../settlement/settlement.port'
import { AllocatedPart } from './allocation'

/**
 * A payment becomes money on the ledger (payments design §2.3, §2.4): its parts, allocated at posting, credit the orders;
 * the tender is debited; a cash rounding goes to `cash_rounding`, so the order settles to the haléř and the drawer to the
 * crown. In the transaction of the cause (XC-10). The caller locked the orders and wrote the `PaymentPart` rows.
 */
@Injectable()
export class PaymentPostingService {
  constructor(private readonly ledger: LedgerService) {}

  async settle(
    tx: TenantTx,
    payment: { id: string; tender: Tender; amountMinor: number; roundingMinor: number },
    parts: readonly AllocatedPart[],
    actor: LedgerActor,
    paidAt: Date,
  ): Promise<void> {
    const posted = await this.ledger.post(tx, {
      kind: tenderPosting(payment.tender).kind,
      actor,
      occurredAt: paidAt,
      entries: paymentEntries(payment, parts),
    })
    if (posted === null) throw new Error('A paid payment posts an amount.')
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: PaymentStatus.paid, paidAt, ledgerTransactionId: posted.transactionId },
    })
  }
}
