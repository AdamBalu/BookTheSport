import { Injectable } from '@nestjs/common'

import {
  ActorKind,
  Currency,
  LedgerTransactionKind,
  Refund,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { roundCash } from '../ledger/cash-rounding'
import { LedgerService } from '../ledger/ledger.service'
import { LedgerActor, RefundDestination, refundEntries } from '../ledger/posting'
import type { TenantTx } from '../settlement/settlement.port'
import { DEAD_VOUCHER_MONEY, IMPORTED_MONEY, RefundSlice, tenderRefund } from './refund-split'

/** Who the money goes to and in what currency. */
export interface RefundHolder {
  centreId: string
  currency: Currency
  customerProfileId: string
  /** The survivor of a merge; null for an anonymised profile, so a balance nobody could use is never made. */
  creditProfileId: string | null
}

/** What every `Refund` of one request says. */
export interface RefundContext {
  target: RefundTarget
  reason: RefundReason
  note: string | null
  staffId: string | null
  updatedBy: string | null
  actor: LedgerActor
  now: Date
}

/**
 * One `Refund` and its balanced transaction, for the refund walk and the payout alike (credit design §2.7). Credit money
 * goes to credit whatever was asked, and the row says so; cash rounds as the drawer hands it back (plan P13).
 */
@Injectable()
export class RefundWriter {
  constructor(
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async write(
    tx: TenantTx,
    slice: Pick<RefundSlice, 'orderId' | 'paymentId' | 'bookingId' | 'tender' | 'amountMinor' | 'shares'>,
    holder: RefundHolder,
    context: RefundContext,
    clientRequestId: string | null,
  ): Promise<Refund> {
    const route = tenderRefund(slice.tender)
    const askedCredit = route.onlyToCredit || (context.target === RefundTarget.credit && !route.onlyBack)
    const toCredit = askedCredit && !(await this.isTestGatewayMoneyOnLive(tx, slice))
    const tender =
      toCredit || slice.tender === IMPORTED_MONEY || slice.tender === DEAD_VOUCHER_MONEY ? null : slice.tender
    const roundingMinor =
      tender !== null && route.rounds ? roundCash(slice.amountMinor, holder.currency).roundingMinor : 0
    const posted = await this.ledger.post(tx, {
      kind: LedgerTransactionKind.refund,
      actor: context.actor,
      occurredAt: context.now,
      entries: refundEntries(
        slice,
        await this.destinationOf(tx, slice.paymentId, tender, holder.creditProfileId),
        roundingMinor,
      ),
    })
    if (posted === null) throw new Error('A refund posts an amount.')
    const status = toCredit ? RefundStatus.accepted : route.status
    const refund = await tx.refund.create({
      data: {
        centreId: holder.centreId,
        orderId: slice.orderId,
        paymentId: slice.paymentId,
        bookingId: slice.bookingId,
        ledgerTransactionId: posted.transactionId,
        staffId: context.staffId,
        actorKind: context.actor.kind,
        target: toCredit ? RefundTarget.credit : RefundTarget.original_method,
        tender,
        status,
        reason: context.reason,
        note: context.note,
        amountMinor: slice.amountMinor,
        roundingMinor,
        acceptedAt: status === RefundStatus.accepted ? context.now : null,
        clientRequestId,
        updatedBy: context.updatedBy,
      },
    })
    // ADM-5 is staff actions: a customer's own cancellation or the system's refund has no staff actor (design §6).
    if (context.actor.kind === ActorKind.staff)
      await this.audit.record(tx, {
        entityType: 'Refund',
        entityId: refund.id,
        oldValues: null,
        newValues: {
          amountMinor: refund.amountMinor,
          roundingMinor,
          target: refund.target,
          tender: refund.tender,
          status,
          reason: refund.reason,
          hasNote: refund.note !== null,
          paymentId: refund.paymentId,
          orderId: refund.orderId,
          bookingId: refund.bookingId,
        },
        anchors: { customerProfileId: holder.customerProfileId },
      })
    return refund
  }

  /**
   * Test money refunded once the centre is live goes back the way it came, to the test gateway, and never becomes credit
   * that could pay for a real court (credit design §2.9). No money moves, and the customer's refund still has its row.
   */
  private async isTestGatewayMoneyOnLive(
    tx: TenantTx,
    slice: Pick<RefundSlice, 'paymentId' | 'tender'>,
  ): Promise<boolean> {
    if (slice.tender !== Tender.gateway || slice.paymentId === null) return false
    const { testMode, gatewayAccountId } = await tx.payment.findUniqueOrThrow({
      where: { id: slice.paymentId },
      select: { testMode: true, gatewayAccountId: true },
    })
    return testMode && (await this.ledger.gatewayWentLive(tx, gatewayAccountId))
  }

  /** The account the money lands on: a voucher's own, read from its payment, the tender's, or the holder's credit. */
  private async destinationOf(
    tx: TenantTx,
    paymentId: string | null,
    tender: Tender | null,
    creditProfileId: string | null,
  ): Promise<RefundDestination> {
    if (tender === null) return { creditProfileId: creditProfileId ?? '' }
    if (tender !== Tender.voucher) return { tender }
    if (paymentId === null) throw new Error('A voucher refund names its payment.')
    const { giftVoucherId } = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { giftVoucherId: true },
    })
    if (giftVoucherId === null) throw new Error('A voucher payment names its voucher.')
    return { voucherId: giftVoucherId }
  }
}
