import { Injectable } from '@nestjs/common'

import { BookingOrigin } from '../../../generated/prisma'
import { TenantTx } from '../../sales/settlement/settlement.port'

/**
 * The touch rule of the reception calendar (design §2.7, binding for later cards): a write that changes how a booking
 * looks on the calendar without updating its row (a payment, a check-in, a benefit-card use) touches the row, so the
 * day's change stamp (`max(updated_at)`) moves and every open calendar refetches. Only `updatedAt` and `updatedBy`
 * change; the version stays, so an open panel is not made stale by a payment. An imported history row is not touched: it
 * never changes (ADR-0007, `booking_imported_history_immutable`), and no calendar shows its money. Exported by
 * `BookingModule` (depcruise `booking-public-surface`).
 */
@Injectable()
export class BookingTouch {
  /** In the caller's tenant transaction; `updatedBy` is the actor's `UserAccount` id, null for the system. */
  async touch(tx: TenantTx, bookingIds: readonly string[], updatedBy: string | null): Promise<void> {
    if (bookingIds.length === 0) return
    await tx.booking.updateMany({
      where: { id: { in: [...bookingIds] }, origin: { not: BookingOrigin.imported_history } },
      data: { updatedAt: new Date(), updatedBy },
    })
  }
}
