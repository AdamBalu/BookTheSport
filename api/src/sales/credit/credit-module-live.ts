import { Injectable } from '@nestjs/common'

import { RefundTarget } from '../../../generated/prisma'
import {
  countedItem,
  ModuleLiveItem,
  ModuleLiveKindEnum,
  ModuleLiveSource,
  TenantTx,
} from '../../platform/centres/module-live.port'
import { CentreModuleEnum } from '../../tenancy/centre-modules'

/** Kredit: accounts holding a balance, and a cancellation policy that would refund to one (§5). */
@Injectable()
export class CreditModuleLive implements ModuleLiveSource {
  readonly module = CentreModuleEnum.CREDIT

  async live(tx: TenantTx): Promise<ModuleLiveItem[]> {
    const [row] = await tx.$queryRaw<{ accounts: number }[]>`
      SELECT COUNT(*)::int AS accounts FROM (
        SELECT a.id FROM ledger_account a
          JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        WHERE a.centre_id = app_current_centre_id() AND a.kind = 'customer_credit'
        GROUP BY a.id
        HAVING SUM(e.amount_minor) <> 0
      ) AS held`
    if (!row) throw new Error('A count always answers.')
    const policy = await tx.cancellationPolicy.findFirstOrThrow({
      where: { archivedAt: null },
      select: { refundTarget: true },
    })
    return [
      ...countedItem(ModuleLiveKindEnum.CREDIT_BALANCES, row.accounts),
      ...(policy.refundTarget === RefundTarget.credit
        ? [{ kind: ModuleLiveKindEnum.REFUND_TO_CREDIT, count: null }]
        : []),
    ]
  }
}
