import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BookingEventKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { WriteOffDto } from './desk-payments.dto'

/**
 * `POST /due-parts/:duePartId/write-off` (payments design §2.11): the centre admin writes off what is outstanding of a due
 * part, whole. A `fee_waiver` posting, a `fee_waived` event per booking it names, and the audit. Free text never reaches
 * those append-only rows, so the route takes none: no mutable row could hold it.
 */
@Injectable()
export class WriteOffService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly orders: OrdersService,
    private readonly ledger: LedgerService,
    private readonly settlement: BookingSettlementService,
    private readonly audit: AuditService,
  ) {}

  @Transactional()
  async writeOff(duePartId: string, body: WriteOffDto): Promise<void> {
    const tx = this.txHost.tx
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A write-off needs a staff actor (Access.staff).')
    const part = await tx.orderDuePart.findFirstOrThrow({
      where: { id: duePartId, deletedAt: null },
      select: { id: true, centreId: true, orderId: true },
    })
    await this.orders.lockOrders(tx, [part.orderId])
    const shares = (await this.ledger.outstandingRows(tx, { orderIds: [part.orderId] })).filter(
      (share) => share.duePartId === duePartId,
    )
    if (shares.length === 0)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.NOTHING_DUE, 'Nothing is outstanding on this item.')
    const now = new Date()
    await this.ledger.writeOff(tx, part.orderId, shares, {
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      occurredAt: now,
    })
    const bookings = shares.flatMap((share) => (share.bookingId === null ? [] : [share]))
    await tx.bookingEvent.createMany({
      data: bookings.map((share) => ({
        centreId: part.centreId,
        bookingId: share.bookingId ?? '',
        kind: BookingEventKind.fee_waived,
        actorKind: ActorKind.staff,
        actorAccountId: staff.userAccountId,
        details: { waivedFeeMinor: share.outstandingMinor, reason: body.reason },
      })),
    })
    await this.audit.record(tx, {
      entityType: 'DuePartWriteOff',
      entityId: duePartId,
      oldValues: null,
      newValues: {
        reason: body.reason,
        amountMinor: shares.reduce((sum, share) => sum + share.outstandingMinor, 0),
        orderId: part.orderId,
      },
    })
    await this.settlement.syncPaid(
      tx,
      bookings.map((share) => share.bookingId ?? ''),
      { kind: ActorKind.staff, accountId: staff.userAccountId },
      now,
    )
  }
}
