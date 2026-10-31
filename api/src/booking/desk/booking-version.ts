import { HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { TenantTx } from '../../sales/settlement/settlement.port'

/** 409 `BOOKING_CHANGED [version]` (reception-calendar design §6): the current version, so the panel refreshes. */
export const bookingChanged = (version: number) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.BOOKING_CHANGED, 'The booking has changed since it was shown.', [
    String(version),
  ])

/**
 * A panel action's booking (unknown, foreign or soft-deleted: 404), read by `read` again once its order is locked
 * (`CancellationService.lockOrder`), so what the action decides on is what it writes over; a version other than the
 * panel's is `BOOKING_CHANGED` before any write (design §6). The no-show, the staff cancel and the move share it.
 */
export async function readLockedBooking<T extends { version: number }>(
  tx: TenantTx,
  orders: { lockOrder(tx: TenantTx, orderId: string): Promise<void> },
  bookingId: string,
  expectedVersion: number,
  read: (where: { id: string; deletedAt: null }) => Promise<T>,
): Promise<T> {
  const where = { id: bookingId, deletedAt: null }
  const { orderId } = await tx.booking.findFirstOrThrow({ where, select: { orderId: true } })
  await orders.lockOrder(tx, orderId)
  const row = await read(where)
  if (row.version !== expectedVersion) throw bookingChanged(row.version)
  return row
}

/** The loser of a race (a version-guarded update matched nothing): 409 with the current version, never 404. */
export async function bookingChangedNow(tx: TenantTx, bookingId: string): Promise<Error> {
  const current = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { version: true } })
  return bookingChanged(current.version)
}
