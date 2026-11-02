import { Injectable } from '@nestjs/common'

import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { CreditTopUpsService, TestDrawsSpent } from '../../sales/credit/credit-top-ups.service'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { TestHoldingVoids } from '../products/test-holding-voids.service'

/** What one walk took back: the audit entry's sums, and the preview's figures. */
export interface TestMoneyTaken {
  testCreditVoidedMinor: number
  testCreditVoidedCount: number
  testPaymentsVoidedMinor: number
  testPaymentsVoidedCount: number
  testHoldingsVoidedMinor: number
  testHoldingsVoidedCount: number
  testFutureBookingCount: number
  testDebtCount: number
}

interface WalkActor {
  actor: Parameters<LedgerService['post']>[1]['actor']
  /** Who the rows and audit entries name. */
  accountId: string
  now: Date
}

/**
 * Credit design §2.9, ADR-0126, with the row already live: what paid for a court or a debt first, then the holdings test
 * money bought, so the credit a court drew is back on the balance for the voids that follow. The status change and the sums
 * in the caller's audit entry are what staff read: the bookings stay on the calendar, unpaid. In the caller's tenant
 * transaction, for the switch, its preview, and a restore that brought back what the switch took. A stamp takes a payment
 * out of the walk, so what has been walked is not walked twice.
 */
@Injectable()
export class TestMoneyWalk {
  constructor(
    private readonly topUps: CreditTopUpsService,
    private readonly refunds: RefundsService,
    private readonly holdings: TestHoldingVoids,
    private readonly bookingSettlement: BookingSettlementService,
  ) {}

  async run(tx: TenantTx, { actor, accountId, now }: WalkActor): Promise<TestMoneyTaken> {
    const spent: TestDrawsSpent = new Map()
    const payments = await this.refunds.voidTestPayments(tx, actor, now, spent)
    const holdings = await this.holdings.voidAll(tx, { actor, updatedBy: accountId, now }, spent)
    await this.bookingSettlement.syncPaid(
      tx,
      [...payments.bookingIds, ...holdings.bookingIds],
      { kind: actor.kind, accountId },
      now,
    )
    const credit = await this.topUps.voidTestMoney(tx, actor, now, spent)
    return {
      testCreditVoidedMinor: credit.voidedMinor,
      testCreditVoidedCount: credit.voidedCount,
      testPaymentsVoidedMinor: payments.voidedMinor,
      testPaymentsVoidedCount: payments.voidedCount,
      testHoldingsVoidedMinor: holdings.voidedMinor,
      testHoldingsVoidedCount: holdings.holdingCount,
      testFutureBookingCount: new Set([...payments.courtBookingIds, ...holdings.bookingIds]).size,
      testDebtCount: payments.debtCount + holdings.debtCount,
    }
  }
}
