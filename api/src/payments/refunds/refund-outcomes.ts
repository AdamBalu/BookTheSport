import { Injectable } from '@nestjs/common'

import { RefundStatus } from '../../../generated/prisma'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundOutcomePosting, RefundsService } from '../../sales/refunds/refunds.service'
import type { TenantTx } from '../../sales/settlement/settlement.port'

/**
 * How a gateway refund ends, for the worker and a person resolving it alike. A failure puts the money back on the order,
 * so the booking's status follows it (§2.6), which sales cannot do itself.
 */
@Injectable()
export class RefundOutcomes {
  constructor(
    private readonly orders: OrdersService,
    private readonly refunds: RefundsService,
    private readonly settlement: BookingSettlementService,
  ) {}

  accept(
    tx: TenantTx,
    refund: { id: string },
    from: readonly RefundStatus[],
    posting: RefundOutcomePosting,
  ): Promise<boolean> {
    return this.refunds.acceptRefund(tx, refund.id, from, posting)
  }

  async fail(
    tx: TenantTx,
    refund: { id: string; orderId: string; bookingId: string | null },
    from: readonly RefundStatus[],
    posting: RefundOutcomePosting,
  ): Promise<boolean> {
    await this.orders.lockOrders(tx, [refund.orderId])
    if (!(await this.refunds.reverseRefund(tx, refund.id, from, posting))) return false
    if (refund.bookingId !== null)
      await this.settlement.syncPaid(
        tx,
        [refund.bookingId],
        { kind: posting.actor.kind, accountId: posting.updatedBy },
        posting.now,
      )
    return true
  }
}
