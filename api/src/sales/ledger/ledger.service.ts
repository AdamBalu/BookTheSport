import { Injectable } from '@nestjs/common'

import { LedgerTransactionKind } from '../../../generated/prisma'
import type { OutstandingRow, TenantTx } from '../settlement/settlement.port'
import {
  gatewayWentLive,
  OpenItemRow,
  openItems,
  outstandingRows,
  overpaidOf,
  OwedRow,
  owedRows,
  passBalances,
  passDrawnAt,
  payableRows,
  reservedUsesOf,
  TenderEntries,
  tenderEntriesOf,
  voucherAvailable,
  voucherBalances,
} from './balances'
import { LedgerActor, LedgerPosting, postLedger, writeOffEntries } from './posting'

/**
 * The double-entry core (ADR-0005, payments design §2.1, §5.1). Every money write is a balanced transaction here, in the
 * same database transaction as its cause (XC-10). The entries are the only record of what is settled, owed or held.
 */
@Injectable()
export class LedgerService {
  post(tx: TenantTx, t: LedgerPosting): Promise<{ transactionId: string } | null> {
    return postLedger(tx, t)
  }

  /** A debt written off (payments design §2.11): the shares as they stand, each on its due part and booking. */
  writeOff(
    tx: TenantTx,
    orderId: string,
    shares: readonly OutstandingRow[],
    posting: { actor: LedgerActor; occurredAt: Date },
  ): Promise<{ transactionId: string } | null> {
    return postLedger(tx, {
      kind: LedgerTransactionKind.fee_waiver,
      entries: writeOffEntries(orderId, shares),
      ...posting,
    })
  }

  /** When test money was overtaken by real money, or null; holds the account rows' lock until commit. */
  gatewayWentLive(tx: TenantTx): Promise<Date | null> {
    return gatewayWentLive(tx)
  }

  /** What is outstanding per (order, due part, booking), due or not: the desk's due list reads it. */
  outstandingRows(
    tx: TenantTx,
    scope: { orderIds: readonly string[] } | { profileId: string },
  ): Promise<OutstandingRow[]> {
    return outstandingRows(tx, scope)
  }

  /** What the customer can pay online on one order: the charges of unresolved cards are the desk's. */
  payableRows(tx: TenantTx, orderId: string): Promise<OutstandingRow[]> {
    return payableRows(tx, orderId)
  }

  /** Every past-due share of these profiles: the debt a customer pays online (BKG-13). */
  owedRows(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<OwedRow[]> {
    return owedRows(tx, profileIds, now)
  }

  /** Every past-due share of the centre, oldest first: the desk's "Nezaplaceno". */
  openItems(
    tx: TenantTx,
    now: Date,
    page: { take: number; skip: number },
  ): Promise<{ rows: OpenItemRow[]; total: number }> {
    return openItems(tx, now, page)
  }

  /** What each pass account still holds, positive; 0 for a pass with no entries. */
  passBalances(tx: TenantTx, passIds: readonly string[]): Promise<Map<string, number>> {
    return passBalances(tx, passIds)
  }

  /** What the desk draw made at that instant took off the pass. */
  passDrawnAt(tx: TenantTx, passId: string, occurredAt: Date): Promise<number> {
    return passDrawnAt(tx, passId, occurredAt)
  }

  /** What each voucher still holds, positive, before any live reservation. */
  voucherBalances(tx: TenantTx, voucherIds: readonly string[]): Promise<Map<string, number>> {
    return voucherBalances(tx, voucherIds)
  }

  /** What these orders hold beyond what they owe. */
  overpaidOf(tx: TenantTx, orderIds: readonly string[]): Promise<number> {
    return overpaidOf(tx, orderIds)
  }

  /** What a voucher can spend now: its balance less live gateway reservations. */
  voucherAvailable(tx: TenantTx, voucherId: string, now: Date): Promise<number> {
    return voucherAvailable(tx, voucherId, now)
  }

  /** The uses live gateway payments reserve, per allowance; an allowance with none has no key. */
  reservedUsesOf(tx: TenantTx, allowanceIds: readonly string[], now: Date): Promise<Map<string, number>> {
    return reservedUsesOf(tx, allowanceIds, now)
  }

  /** What a booking's pass and voucher stand at, read back from its entries: cancel and move reverse this. */
  tenderEntriesOf(tx: TenantTx, bookingId: string): Promise<TenderEntries> {
    return tenderEntriesOf(tx, bookingId)
  }
}
