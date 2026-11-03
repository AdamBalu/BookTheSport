import { Inject, Injectable } from '@nestjs/common'

import { ActorKind, BookingEventKind, BookingOrigin, BookingStatus } from '../../../generated/prisma'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { BookingTouch } from '../calendar/booking-touch'
import { BookingCompletionService } from '../completion/booking-completion.service'
import { bookingChangedNow } from '../desk/booking-version'

/** Who moved the money: the event's actor kind and account, `updatedBy` too; no account for the system or a customer. */
export interface SettlementActor {
  kind: ActorKind
  accountId: string | null
}

/** The status the money says, for a confirmed booking; other statuses keep theirs (payments design §2.6). */
function statusOfMoney(status: BookingStatus, settledMinor: number, totalMinor: number): BookingStatus {
  if (status === BookingStatus.confirmed_unpaid && settledMinor >= totalMinor) return BookingStatus.confirmed_paid
  if (status === BookingStatus.confirmed_paid && settledMinor < totalMinor) return BookingStatus.confirmed_unpaid
  return status
}

/**
 * A booking's status follows the money (payments design §2.6). Sales never imports booking, so the booking module owns
 * this: every settlement calls it, in its own transaction, with the order locked. It also closes what the money was the
 * last thing holding open (`completeIfDone`, check-in design §7.3). An imported history row stands as it was: a debt on it
 * is paid in the ledger, and its status never follows the money (data migration design §7.3).
 */
@Injectable()
export class BookingSettlementService {
  constructor(
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly touch: BookingTouch,
    private readonly completion: BookingCompletionService,
  ) {}

  async syncPaid(tx: TenantTx, bookingIds: readonly string[], actor: SettlementActor, now: Date): Promise<void> {
    if (bookingIds.length === 0) return
    const ids = [...new Set(bookingIds)]
    const rows = await tx.booking.findMany({
      where: { id: { in: ids }, origin: { not: BookingOrigin.imported_history }, deletedAt: null },
      select: { id: true, centreId: true, status: true, version: true },
    })
    const totals = await tx.orderLine.groupBy({
      by: ['bookingId'],
      where: { bookingId: { in: ids }, kind: { in: [...TOTAL_LINE_KINDS] } },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    const totalOf = new Map(totals.map((total) => [total.bookingId, total._sum.amountMinor ?? 0]))
    const settled = await this.settlement.settledByBooking(tx, ids)
    for (const row of rows) {
      const next = statusOfMoney(row.status, settled.get(row.id) ?? 0, totalOf.get(row.id) ?? 0)
      if (next === row.status) continue
      const { count } = await tx.booking.updateMany({
        where: { id: row.id, version: row.version },
        data: { status: next, version: { increment: 1 }, updatedBy: actor.accountId },
      })
      if (count === 0) throw await bookingChangedNow(tx, row.id)
      await tx.bookingEvent.create({
        data: {
          centreId: row.centreId,
          bookingId: row.id,
          kind: BookingEventKind.status_changed,
          fromStatus: row.status,
          toStatus: next,
          actorKind: actor.kind,
          actorAccountId: actor.accountId,
        },
      })
    }
    await this.touch.touch(tx, ids, actor.accountId)
    await this.completion.completeIfDone(tx, ids, now)
  }
}
