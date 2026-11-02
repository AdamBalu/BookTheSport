import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, BillingDocumentKind, Prisma, RefundReason, RefundStatus, Tender } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { BookingSettlementService } from '../../booking/settlement/booking-settlement.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { HoldingVoids } from '../../products/holdings/holding-voids.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { requireRefundTarget } from '../../tenancy/require-module'
import { REFUND_INCLUDE, RefundMapper } from './refund.mapper'
import { RefundOutcomes } from './refund-outcomes'
import { REFUND_ROW_INCLUDE, RefundRowMapper } from './refund-row.mapper'
import { RefundRowDto, RefundSectionEnum, RefundsQuery } from './refund-rows.dto'
import { CreateRefundDto, RefundDto, RefundPreviewDto, RefundPreviewQuery, ResolveRefundDto } from './refunds.dto'
import { RefundOutcomeEnum } from './refunds.enum'

/** §2.7: `failed` is also open from `accepted`, since a later rejection reaches the merchant only by e-mail. */
const RESOLVABLE_FROM: Readonly<Record<RefundOutcomeEnum, readonly RefundStatus[]>> = {
  [RefundOutcomeEnum.ACCEPTED]: [RefundStatus.needs_check],
  [RefundOutcomeEnum.FAILED]: [RefundStatus.needs_check, RefundStatus.accepted],
}

/**
 * `POST /payments/:paymentId/refunds` (payments design §2.7): the correction of a mistyped desk payment on an active
 * booking, which reopens what is owed, and goodwill on money that is over, which writes it down. The re-issue of a failed
 * refund is this route too. Nothing here calls a gateway: the worker sends what stays `pending`, and `resolve` records
 * what a person found out about what it sent.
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
    private readonly rowMapper: RefundRowMapper,
    private readonly outcomes: RefundOutcomes,
    private readonly audit: AuditService,
    private readonly voids: HoldingVoids,
    private readonly centres: CentreContextStore,
  ) {}

  @Transactional()
  async create(paymentId: string, body: CreateRefundDto): Promise<RefundDto[]> {
    const staff = this.staffWhoMayRefund()
    requireRefundTarget(this.centres.modules(), body.target)
    const tx = this.txHost.tx
    const now = new Date()
    const payment = await tx.payment.findFirstOrThrow({
      where: { id: paymentId, deletedAt: null },
      select: { parts: { select: { orderId: true } } },
    })
    const orderIds = [...new Set(payment.parts.map((part) => part.orderId))]
    await this.orders.lockOrders(tx, orderIds)
    // After the locks, so a parallel double tap waits and finds the first answer.
    const replay = await this.answer(body.clientRequestId)
    if (replay.length > 0) return replay
    await this.voids.assertPaymentRefundable(tx, orderIds, body.amountMinor)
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

  /** What the dialog shows before anyone confirms: the walk `create` would take, read only. */
  async preview(paymentId: string, query: RefundPreviewQuery): Promise<RefundPreviewDto> {
    this.staffWhoMayRefund()
    requireRefundTarget(this.centres.modules(), query.target)
    const tx = this.txHost.tx
    await tx.payment.findFirstOrThrow({ where: { id: paymentId, deletedAt: null }, select: { id: true } })
    const { amountMinor, target } = query
    const { roundingMinor } = await this.refunds.previewForPayment(tx, { paymentId, amountMinor, target })
    return {
      amountMinor,
      roundingMinor,
      handedOverMinor: amountMinor + roundingMinor,
    }
  }

  /** `GET /refunds`: the page and its total in one transaction, newest first. */
  @Transactional()
  async getAll(query: RefundsQuery): Promise<{ data: RefundRowDto[]; total: number }> {
    this.staffWhoMayRefund()
    const tx = this.txHost.tx
    const where: Prisma.RefundWhereInput = {
      ...(query.status === undefined ? {} : { status: { in: query.status } }),
      AND: query.section === undefined ? [] : [await this.sectionWhere(query.section)],
    }
    const rows = await tx.refund.findMany({
      where,
      include: REFUND_ROW_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.pageSize,
      skip: query.pageNumber * query.pageSize,
    })
    const documents = await this.payoutDocuments(rows)
    return {
      data: rows.map((row) => this.rowMapper.mapRowToDto(row, documents.get(row.orderId) ?? null)),
      total: await tx.refund.count({ where }),
    }
  }

  /** A payout is its own order, so that order's credit note is its document. */
  private async payoutDocuments(rows: readonly { orderId: string; reason: RefundReason }[]) {
    const orderIds = rows.filter((row) => row.reason === RefundReason.credit_payout).map((row) => row.orderId)
    const documents = await this.txHost.tx.billingDocument.findMany({
      where: { orderId: { in: orderIds }, kind: BillingDocumentKind.credit_note },
    })
    return new Map(documents.flatMap((document) => (document.orderId === null ? [] : [[document.orderId, document]])))
  }

  /** A `failed` refund asks for a person only while its payment has money left to send (G-P4). */
  private async sectionWhere(section: RefundSectionEnum): Promise<Prisma.RefundWhereInput> {
    const overtaken = await this.refunds.failedWithNothingLeft(this.txHost.tx)
    return section === RefundSectionEnum.CHECK
      ? { status: { in: [RefundStatus.needs_check, RefundStatus.failed] }, id: { notIn: overtaken } }
      : {
          OR: [
            { status: { in: [RefundStatus.pending, RefundStatus.sending, RefundStatus.accepted] } },
            { id: { in: overtaken } },
          ],
        }
  }

  /**
   * `POST /refunds/:refundId/resolve` (§2.7): only a gateway refund has an outcome to find out; cash, terminal and credit
   * moved when they were written. The audit row goes first, so the credit note's number stays last (§6), and a refusal
   * takes it back.
   */
  @Transactional()
  async resolve(refundId: string, { outcome }: ResolveRefundDto): Promise<RefundDto> {
    const staff = this.staffWhoMayRefund()
    const tx = this.txHost.tx
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { order: { select: { customerProfileId: true } } },
    })
    const from = RESOLVABLE_FROM[outcome]
    const posting = {
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      updatedBy: staff.userAccountId,
      now: new Date(),
    }
    await this.audit.record(tx, {
      entityType: 'Refund',
      entityId: refundId,
      oldValues: { status: refund.status },
      newValues: { status: outcome },
      // On both sides: a system refund has no entry of its own, so this is the log's only record of how much and why.
      anchors: {
        customerProfileId: refund.order.customerProfileId,
        amountMinor: refund.amountMinor,
        target: refund.target,
        tender: refund.tender,
        reason: refund.reason,
        hasNote: refund.note !== null,
      },
    })
    const resolved =
      refund.tender === Tender.gateway &&
      (outcome === RefundOutcomeEnum.ACCEPTED
        ? await this.outcomes.accept(tx, refund, from, posting)
        : await this.outcomes.fail(tx, refund, from, posting))
    if (!resolved)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_NOT_RESOLVABLE,
        'This refund can no longer be settled that way.',
      )
    return this.mapper.mapRefundToDto(
      await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: REFUND_INCLUDE }),
    )
  }

  private staffWhoMayRefund() {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A refund route needs a staff actor (Access.staff).')
    assertMayRefund(staff)
    return staff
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
