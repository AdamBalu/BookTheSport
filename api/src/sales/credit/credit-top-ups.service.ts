import { HttpStatus, Injectable } from '@nestjs/common'

import {
  DuePartPurpose,
  LedgerTransactionKind,
  OrderLineKind,
  Refund,
  RefundReason,
  RefundTarget,
  Tender,
} from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LedgerService } from '../ledger/ledger.service'
import { creditPayoutEntries, creditTopUpEntries, currentCentre, LedgerActor } from '../ledger/posting'
import { RefundWriter } from '../refunds/refund-writer.service'
import type { TenantTx } from '../settlement/settlement.port'
import { CreditService } from './credit.service'

/** A top-up's order: what its `Payment` settles, and what `charge` posts against. */
interface TopUpOrder {
  orderId: string
  duePartId: string
}

/**
 * A top-up is an order with no booking (credit design §2.1, §2.3): one `credit_top_up` line at VAT 0, so no booking total
 * or price reader sees it, and one charge part due now. An abandoned attempt leaves an order that owes nothing.
 */
@Injectable()
export class CreditTopUpsService {
  constructor(
    private readonly credit: CreditService,
    private readonly ledger: LedgerService,
    private readonly refunds: RefundWriter,
  ) {}

  async create(
    tx: TenantTx,
    input: {
      profileId: string
      amountMinor: number
      createdByStaffId: string | null
      updatedBy: string | null
      now: Date
    },
  ): Promise<TopUpOrder> {
    return this.orderOf(tx, OrderLineKind.credit_top_up, input)
  }

  /**
   * A failed gateway refund gives the credit back (credit design §2.7, Review Focus 3): the `refund` reversal alone would
   * leave the customer with neither the money nor the credit. Adding needs no balance, only the lock.
   */
  async restoreAfterFailedRefund(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    await this.credit.lock(tx, topUp.profileId)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, topUp.profileId, topUp.amountMinor),
    })
  }

  /**
   * `credit_top_up`: Dr the order, Cr the customer's credit, before the money posts, so that an allocation finds it owed
   * (Review Focus 2). A profile merged in the meantime has its money land on the survivor (§2.3). The lock only spares a
   * concurrent spend the version conflict; a top-up takes nothing down.
   */
  async charge(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    const { mergedIntoId } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: topUp.profileId },
      select: { mergedIntoId: true },
    })
    const profileId = mergedIntoId ?? topUp.profileId
    await this.credit.lock(tx, profileId)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, profileId, topUp.amountMinor),
    })
  }

  /**
   * Undoes `amountMinor` of a top-up whose money is going back (credit design §2.7): `credit_top_up` with opposite signs,
   * so the order nets 0 beside the `refund`. Spent or reserved money cannot go back: 409 `CREDIT_INSUFFICIENT`. The caller
   * locked the order.
   */
  async reverse(
    tx: TenantTx,
    topUp: TopUpOrder & { profileId: string; amountMinor: number },
    actor: LedgerActor,
    occurredAt: Date,
  ): Promise<void> {
    await this.credit.lockAtLeast(tx, topUp.profileId, topUp.amountMinor, occurredAt)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_top_up,
      actor,
      occurredAt,
      entries: creditTopUpEntries(topUp.orderId, topUp.duePartId, topUp.profileId, 0 - topUp.amountMinor),
    })
  }

  /**
   * Hands back all that is available (credit design §2.7, worked example F): a new order with one `credit_payout` line,
   * `credit_payout` and `refund` on it, so it nets 0. What a live payment reserves stays. A stale `expectedMinor` is 409
   * `CREDIT_CHANGED [availableMinor]`. The caller issues the credit note, last in the transaction (§6).
   */
  async payout(
    tx: TenantTx,
    input: {
      profileId: string
      expectedMinor: number
      tender: Extract<Tender, 'cash' | 'card_terminal'>
      staffId: string
      updatedBy: string
      clientRequestId: string
      actor: LedgerActor
      now: Date
    },
  ): Promise<Refund> {
    const { profileId, expectedMinor: amountMinor, staffId, updatedBy, actor, now } = input
    await this.credit.lock(tx, profileId)
    const availableMinor = await this.credit.available(tx, profileId, now)
    if (availableMinor !== amountMinor)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CREDIT_CHANGED, 'The credit available has changed.', [
        String(availableMinor),
      ])
    const { orderId, duePartId } = await this.orderOf(tx, OrderLineKind.credit_payout, {
      profileId,
      amountMinor,
      createdByStaffId: staffId,
      updatedBy,
      now,
    })
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.credit_payout,
      actor,
      occurredAt: now,
      entries: creditPayoutEntries(orderId, duePartId, profileId, amountMinor),
    })
    const { id: centreId, currency } = await currentCentre(tx)
    return this.refunds.write(
      tx,
      {
        orderId,
        paymentId: null,
        bookingId: null,
        tender: input.tender,
        amountMinor,
        shares: [{ orderDuePartId: duePartId, purpose: DuePartPurpose.charge, amountMinor }],
      },
      { centreId, currency, customerProfileId: profileId, creditProfileId: null },
      {
        target: RefundTarget.original_method,
        reason: RefundReason.credit_payout,
        note: null,
        staffId,
        updatedBy,
        actor,
        now,
      },
      input.clientRequestId,
    )
  }

  /** An order with no booking: one line at VAT 0, so no booking total or price reader sees it, and one part due now. */
  private async orderOf(
    tx: TenantTx,
    kind: Extract<OrderLineKind, 'credit_top_up' | 'credit_payout'>,
    input: {
      profileId: string
      amountMinor: number
      createdByStaffId: string | null
      updatedBy: string | null
      now: Date
    },
  ): Promise<TopUpOrder> {
    const { id: centreId, currency } = await currentCentre(tx)
    const { amountMinor, updatedBy } = input
    const order = await tx.order.create({
      data: {
        centreId,
        customerProfileId: input.profileId,
        createdByStaffId: input.createdByStaffId,
        currency,
        updatedBy,
        dueParts: { create: [{ seq: 1, purpose: DuePartPurpose.charge, amountMinor, dueAt: input.now, updatedBy }] },
        lines: {
          create: [
            {
              kind,
              quantity: 1,
              unitPriceMinor: amountMinor,
              amountMinor,
              vatRateBp: 0,
              updatedBy,
            },
          ],
        },
      },
      select: { id: true, dueParts: { select: { id: true } } },
    })
    const [part] = order.dueParts
    if (part === undefined) throw new Error('This order is born with its due part.')
    return { orderId: order.id, duePartId: part.id }
  }
}
