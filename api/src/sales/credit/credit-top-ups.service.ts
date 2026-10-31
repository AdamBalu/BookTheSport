import { Injectable } from '@nestjs/common'

import { DuePartPurpose, LedgerTransactionKind, OrderLineKind } from '../../../generated/prisma'
import { LedgerService } from '../ledger/ledger.service'
import { creditTopUpEntries, currentCentre, LedgerActor } from '../ledger/posting'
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
              kind: OrderLineKind.credit_top_up,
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
    if (part === undefined) throw new Error('A top-up order is born with its due part.')
    return { orderId: order.id, duePartId: part.id }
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
}
