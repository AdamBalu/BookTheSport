import { Injectable } from '@nestjs/common'

import { OrderLineKind } from '../../../generated/prisma'
import { CheckInFindings, CheckInReasonSource, CheckInSubject } from '../../booking/check-in/check-in-reasons.port'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { coverageOf } from '../coverage/card-coverage'

const MINUTE_MS = 60_000
/** What cards cover, and what a booking's total is made of: depcruise keeps `sales/orders` out of reach (§8). */
const PLAY_LINES: readonly OrderLineKind[] = [
  OrderLineKind.court_time,
  OrderLineKind.surcharge,
  OrderLineKind.imported,
  OrderLineKind.discount,
]
const PRICE_LINES: readonly OrderLineKind[] = [...PLAY_LINES, OrderLineKind.add_on]
const TOTAL_LINES: readonly OrderLineKind[] = [...PRICE_LINES, OrderLineKind.reversal]

const sum = (lines: readonly { amountMinor: number }[]): number =>
  lines.reduce((total, line) => total + line.amountMinor, 0)

/**
 * `verify_benefit` (benefit-cards design §2.5, §7.3): a booking with an unconfirmed use needs the desk, so the kiosk
 * sends it there and the sweep leaves it open. `amountMinor` is the remainder at the declared cards, on the booking's
 * lines as they are now and the use's own snapshot; nothing else is settled on such a booking before Payments (§2.3).
 * Injects nothing; `CheckInReasonsService` drops the `unpaid` it replaces.
 */
@Injectable()
export class BenefitReasonSource implements CheckInReasonSource {
  readonly name = 'benefit'

  async evaluate(tx: TenantTx, subjects: readonly CheckInSubject[]): Promise<Map<string, CheckInFindings>> {
    const minutesOf = new Map(
      subjects.map((subject) => [
        subject.bookingId,
        Math.round((subject.endsAt.getTime() - subject.startsAt.getTime()) / MINUTE_MS),
      ]),
    )
    const uses = await tx.benefitCardUse.findMany({
      where: { bookingId: { in: [...minutesOf.keys()] }, cardsUsed: null },
      select: {
        bookingId: true,
        cardsDeclared: true,
        minutesPerCard: true,
        provider: { select: { name: true } },
        booking: {
          select: {
            resourceId: true,
            orderLines: {
              where: { kind: { in: [...TOTAL_LINES] } },
              select: { kind: true, revision: true, amountMinor: true },
            },
          },
        },
      },
    })
    return new Map(
      uses.map((use): [string, CheckInFindings] => {
        const lines = use.booking.orderLines
        const prices = lines.filter((line) => PRICE_LINES.includes(line.kind))
        const revision = Math.max(0, ...prices.map((line) => line.revision))
        const { remainderMinor } = coverageOf(
          {
            bookingId: use.bookingId,
            resourceId: use.booking.resourceId,
            minutes: minutesOf.get(use.bookingId) ?? 0,
            playMinor: sum(prices.filter((line) => line.revision === revision && PLAY_LINES.includes(line.kind))),
            totalMinor: sum(lines),
            settledByOthersMinor: 0,
          },
          use.cardsDeclared,
          use.minutesPerCard,
        )
        return [
          use.bookingId,
          {
            reasons: [
              {
                kind: 'verify_benefit',
                amountMinor: remainderMinor,
                payLater: null,
                groupId: null,
                groupName: null,
                date: null,
                membershipId: null,
                providerName: use.provider.name,
                cards: use.cardsDeclared,
              },
            ],
            confirmations: [],
          },
        ]
      }),
    )
  }
}
