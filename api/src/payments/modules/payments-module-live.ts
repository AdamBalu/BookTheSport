import { Injectable } from '@nestjs/common'

import { RefundStatus, Tender } from '../../../generated/prisma'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { protectingPaymentWhere } from '../../sales/orders/orders.service'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

const LIVE_REFUND_STATUSES: RefundStatus[] = [RefundStatus.pending, RefundStatus.sending, RefundStatus.needs_check]

/** Online platby: a gateway payment reconcile still asks about, and a refund not finished (§5). */
@Injectable()
export class PaymentsModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.ONLINE_PAYMENTS

  async live(tx: TenantTx, now: Date): Promise<ModuleLiveItem[]> {
    const payments = await tx.payment.count({ where: { ...protectingPaymentWhere(now), tender: Tender.gateway } })
    const refunds = await tx.refund.count({ where: { status: { in: LIVE_REFUND_STATUSES } } })
    return [
      ...countedItem(ModuleLiveKindEnum.LIVE_PAYMENTS, payments),
      ...countedItem(ModuleLiveKindEnum.LIVE_REFUNDS, refunds),
    ]
  }
}
