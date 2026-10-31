import { Injectable } from '@nestjs/common'

import type { OutstandingRow, TenantTx } from '../settlement/settlement.port'
import { outstandingRows } from './balances'
import { LedgerPosting, postLedger } from './posting'

/**
 * The double-entry core (ADR-0005, payments design §2.1, §5.1). Every money write is a balanced transaction here, in the
 * same database transaction as its cause (XC-10). The entries are the only record of what is settled, owed or held.
 */
@Injectable()
export class LedgerService {
  post(tx: TenantTx, t: LedgerPosting): Promise<{ transactionId: string } | null> {
    return postLedger(tx, t)
  }

  /** What is outstanding per (order, due part, booking), due or not: the desk's due list reads it. */
  outstandingRows(
    tx: TenantTx,
    scope: { orderIds: readonly string[] } | { profileId: string },
  ): Promise<OutstandingRow[]> {
    return outstandingRows(tx, scope)
  }
}
