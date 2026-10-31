import { Inject, Injectable } from '@nestjs/common'

import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CheckInFindings, CheckInReasonSource, CheckInSubject } from './check-in-reasons.port'
import { paymentReasons } from './reason-rules'

/**
 * `unpaid` and `debt` (check-in design §5.1): Σ a booking's price lines and reversals (every revision's, so the current
 * revision's) less `SETTLEMENT.settledByBooking`, and `SETTLEMENT.otherDebtMany`. Money facts come from nowhere else.
 */
@Injectable()
export class PaymentReasonSource implements CheckInReasonSource {
  readonly name = 'payment'

  constructor(@Inject(SETTLEMENT) private readonly settlement: Settlement) {}

  async evaluate(tx: TenantTx, subjects: readonly CheckInSubject[], now: Date): Promise<Map<string, CheckInFindings>> {
    const bookingIds = subjects.map((subject) => subject.bookingId)
    const totals = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: { bookingId: { in: bookingIds }, kind: { in: [...TOTAL_LINE_KINDS] } },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    const totalOf = new Map(totals.map((total) => [total.bookingId, total._sum.amountMinor ?? 0]))
    const settled = await this.settlement.settledByBooking(tx, bookingIds)
    const writtenOff = await this.settlement.chargeWrittenOffByBooking(tx, bookingIds)
    const debts = await this.settlement.otherDebtMany(
      tx,
      subjects.map((subject) => ({ bookingId: subject.bookingId, profileId: subject.bookerProfileId })),
      now,
    )
    return new Map(
      subjects.map((subject) => [
        subject.bookingId,
        {
          reasons: paymentReasons({
            totalMinor: (totalOf.get(subject.bookingId) ?? 0) - (writtenOff.get(subject.bookingId) ?? 0),
            settledMinor: settled.get(subject.bookingId) ?? 0,
            payLater: subject.payLater,
            otherDebtMinor: debts.get(subject.bookingId) ?? 0,
          }),
          confirmations: [],
        },
      ]),
    )
  }
}
