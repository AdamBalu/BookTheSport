import { Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { REFUND_INCLUDE, RefundMapper } from './refund.mapper'
import { CreateRefundDto, RefundDto } from './refunds.dto'

/**
 * `POST /payments/:paymentId/refunds` (payments design §2.7): the correction of a mistyped desk payment on an active
 * booking, which reopens what is owed, and goodwill on money that is over, which writes it down. The re-issue of a failed
 * refund is this route too. Nothing here calls a gateway: the worker sends what stays `pending`.
 */
@Injectable()
export class ManualRefundsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly orders: OrdersService,
    private readonly refunds: RefundsService,
    private readonly settlement: BookingSettlementService,
    private readonly mapper: RefundMapper,
  ) {}

  @Transactional()
  async create(paymentId: string, body: CreateRefundDto): Promise<RefundDto[]> {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A manual refund needs a staff actor (Access.staff).')
    assertMayRefund(staff)
    const tx = this.txHost.tx
    const now = new Date()
    const payment = await tx.payment.findFirstOrThrow({
      where: { id: paymentId, deletedAt: null },
      select: { parts: { select: { orderId: true } } },
    })
    await this.orders.lockOrders(tx, [...new Set(payment.parts.map((part) => part.orderId))])
    // After the locks, so a parallel double tap waits and finds the first answer.
    const replay = await this.answer(body.clientRequestId)
    if (replay.length > 0) return replay
    const { refunds, reopenedBookingIds } = await this.refunds.requestForPayment(tx, {
      paymentId,
      amountMinor: body.amountMinor,
      target: body.target,
      reason: body.reason,
      note: body.note ?? null,
      staffId: staff.staffMemberId,
      updatedBy: staff.userAccountId,
      clientRequestId: body.clientRequestId,
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      now,
    })
    await this.settlement.syncPaid(
      tx,
      reopenedBookingIds,
      { kind: ActorKind.staff, accountId: staff.userAccountId },
      now,
    )
    await this.refunds.issueDocumentsOf(tx, refunds)
    return this.answer(body.clientRequestId)
  }

  private async answer(clientRequestId: string): Promise<RefundDto[]> {
    const rows = await this.txHost.tx.refund.findMany({
      where: { clientRequestId: { startsWith: clientRequestId } },
      include: REFUND_INCLUDE,
      orderBy: { id: 'asc' },
    })
    return rows.map((row) => this.mapper.mapRefundToDto(row))
  }
}
