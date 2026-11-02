import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { NotificationKind } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { BookingCallerService } from './booking-caller.service'
import { MyOrderDto } from './my-bookings.dto'
import { MyBookingsMapper } from './my-bookings.mapper'
import { MyBookingsService, orderNotFound } from './my-bookings.service'

/** An order's bookings in court display order (the court's sort order, then its id), as every order answer lists them. */
export const BY_COURT_DISPLAY_ORDER = [{ resource: { sortOrder: 'asc' as const } }, { resourceId: 'asc' as const }]

/**
 * `GET /me/orders/:orderId` and the confirmation's answer (customer-booking design §18.3): the caller's own order with
 * its bookings in court display order, each as `MyBookingsService.toDto` answers it (its own status, QR code, money
 * and cancellation), and whether the order's one `booking_confirmed` e-mail row was written. Another customer's, a
 * foreign or an unknown order → 404 (XC-3). Reads only.
 */
@Injectable()
export class MyOrdersService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly callers: BookingCallerService,
    private readonly myBookings: MyBookingsService,
    private readonly mapper: MyBookingsMapper,
  ) {}

  async get(orderId: string): Promise<MyOrderDto> {
    const caller = await this.callers.require()
    return this.toDto(orderId, caller.profileId, new Date())
  }

  /** The order of `profileId` as `MyOrderDto`; not theirs or without a booking → 404. */
  async toDto(orderId: string, profileId: string, now: Date): Promise<MyOrderDto> {
    const tx = this.txHost.tx
    const rows = await tx.booking.findMany({
      where: { orderId, bookerProfileId: profileId, deletedAt: null },
      select: { id: true },
      orderBy: BY_COURT_DISPLAY_ORDER,
    })
    if (rows.length === 0) throw orderNotFound()
    const bookings = []
    for (const row of rows) bookings.push(await this.myBookings.toDto(row.id, now))
    const emailQueued =
      (await tx.notificationOutbox.count({
        where: { dedupeKey: `${NotificationKind.booking_confirmed}:${orderId}` },
      })) > 0
    return this.mapper.mapMyOrderToDto(orderId, bookings, { emailQueued })
  }
}
