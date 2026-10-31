import { Injectable } from '@nestjs/common'

import { Payment, PaymentStatus, Tender } from '../../../generated/prisma'
import { LedgerService } from '../ledger/ledger.service'
import {
  creditSpendEntries,
  currentCentre,
  EntryDraft,
  LedgerActor,
  paymentEntries,
  tenderPosting,
} from '../ledger/posting'
import { voucherRedeemEntries } from '../ledger/product-postings'
import { TenantTx } from '../settlement/settlement.port'
import { AllocatedPart } from './allocation'

/** A sum taken and paid at once, at the desk or from credit. */
export interface PaidPayment {
  tender: Tender
  /** Set for `Tender.voucher`, and only then: the voucher it draws on. */
  giftVoucherId?: string
  profileId: string
  parts: readonly AllocatedPart[]
  amountMinor: number
  roundingMinor: number
  tenderedMinor: number | null
  actor: LedgerActor
  /** The actor's `UserAccount` id for the audit column; null when no staff member stands behind it. */
  updatedBy: string | null
  clientRequestId: string | null
  testMode: boolean
  paidAt: Date
}

/**
 * A payment becomes money on the ledger (payments design §2.3, §2.4): its parts, allocated at posting, credit the orders;
 * the tender is debited; a cash rounding goes to `cash_rounding`, so the order settles to the haléř and the drawer to the
 * crown. In the transaction of the cause (XC-10). The caller locked the orders; `settle`'s caller also wrote the
 * `PaymentPart` rows.
 */
@Injectable()
export class PaymentPostingService {
  constructor(private readonly ledger: LedgerService) {}

  /** The `Payment`, its parts and its posting, for money that is here already. The caller issues the receipt, last (§6). */
  async recordPaid(tx: TenantTx, input: PaidPayment): Promise<Payment> {
    const { id: centreId, currency } = await currentCentre(tx)
    const payment = await tx.payment.create({
      data: {
        centreId,
        customerProfileId: input.profileId,
        recordedByStaffId: input.actor.staffId,
        tender: input.tender,
        status: PaymentStatus.paid,
        amountMinor: input.amountMinor,
        roundingMinor: input.roundingMinor,
        tenderedMinor: input.tenderedMinor,
        currency,
        testMode: input.testMode,
        clientRequestId: input.clientRequestId,
        ...(input.giftVoucherId === undefined ? {} : { giftVoucherId: input.giftVoucherId }),
        paidAt: input.paidAt,
        updatedBy: input.updatedBy,
      },
    })
    await tx.paymentPart.createMany({
      data: input.parts.map((part) => ({
        centreId,
        paymentId: payment.id,
        orderId: part.orderId,
        orderDuePartId: part.orderDuePartId,
        bookingId: part.bookingId,
        amountMinor: part.amountMinor,
      })),
    })
    await this.settle(tx, payment, input.parts, input.actor, input.paidAt)
    return payment
  }

  async settle(
    tx: TenantTx,
    payment: {
      id: string
      tender: Tender
      customerProfileId: string
      amountMinor: number
      roundingMinor: number
      giftVoucherId?: string | null
    },
    parts: readonly AllocatedPart[],
    actor: LedgerActor,
    paidAt: Date,
  ): Promise<void> {
    const posted = await this.ledger.post(tx, {
      kind: tenderPosting(payment.tender).kind,
      actor,
      occurredAt: paidAt,
      entries: this.entriesOf(payment, parts),
    })
    if (posted === null) throw new Error('A paid payment posts an amount.')
    await tx.payment.update({
      where: { id: payment.id },
      data: { status: PaymentStatus.paid, paidAt, ledgerTransactionId: posted.transactionId },
    })
  }

  private entriesOf(
    payment: Parameters<PaymentPostingService['settle']>[1],
    parts: readonly AllocatedPart[],
  ): EntryDraft[] {
    if (payment.tender === Tender.credit) return creditSpendEntries(payment.customerProfileId, parts)
    if (payment.tender !== Tender.voucher) return paymentEntries(payment, parts)
    if (!payment.giftVoucherId) throw new Error('A voucher payment names its voucher.')
    return voucherRedeemEntries(payment.giftVoucherId, parts)
  }
}
