import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind } from '../../../generated/prisma'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { assertMayRefund } from '../../auth/authorization/staff-permissions'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { HoldingRef, HoldingVoids } from '../../products/holdings/holding-voids.service'
import { CreditService } from '../../sales/credit/credit.service'
import { OrdersService } from '../../sales/orders/orders.service'
import { RefundsService } from '../../sales/refunds/refunds.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { requireRefundTarget } from '../../tenancy/require-module'
import { REFUND_INCLUDE, RefundMapper } from '../refunds/refund.mapper'
import { RefundDto } from '../refunds/refunds.dto'
import { VoidHoldingDto, VoidImportedDto, VoidMembershipDto, VoidPreviewDto } from './void-holding.dto'

const tooLarge = (refundableMinor: number) =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.REFUND_TOO_LARGE,
    'This is more than can still be refunded of this membership.',
    [String(refundableMinor)],
  )

/** An imported holding's dialog: nothing goes anywhere. */
const NO_SPLIT = { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, creditMinor: 0 }

/**
 * A void and its refund, in one transaction (passes design §8.4): the holding stops, an `order_adjustment` makes the order
 * overpaid, and the money goes back through the same `RefundsService.request` a booking's does, with `bookingId` null, so
 * each tender keeps its own rule: credit money goes to credit, cash rounds, a gateway refund stays `pending` for the
 * worker. T2's write-down does not apply: the adjustment has already made the order overpaid.
 */
@Injectable()
export class VoidHoldingService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly orders: OrdersService,
    private readonly voids: HoldingVoids,
    private readonly refunds: RefundsService,
    private readonly credit: CreditService,
    private readonly mapper: RefundMapper,
    private readonly centres: CentreContextStore,
  ) {}

  @Transactional()
  voidPass(id: string, body: VoidHoldingDto): Promise<RefundDto[]> {
    return this.voided({ kind: 'pass', id }, body, null)
  }

  @Transactional()
  voidVoucher(id: string, body: VoidHoldingDto): Promise<RefundDto[]> {
    return this.voided({ kind: 'voucher', id }, body, null)
  }

  @Transactional()
  voidMembership(id: string, body: VoidMembershipDto): Promise<RefundDto[]> {
    return this.voided({ kind: 'membership', id }, body, body.amountMinor)
  }

  /** An imported holding ends with no refund (§8.4): whatever is owed for it is settled outside. Replays read its void. */
  @Transactional()
  async voidImported(ref: HoldingRef, body: VoidImportedDto): Promise<void> {
    const staff = this.staffWhoMayRefund()
    await this.voids.voidImported(this.txHost.tx, ref, {
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      updatedBy: staff.userAccountId,
      now: new Date(),
      reason: body.reason,
    })
  }

  /** The figures of the dialog, read-only. A holding that cannot be voided refuses as the void would. */
  @Transactional()
  async preview(ref: HoldingRef, amountMinor: number | undefined): Promise<VoidPreviewDto> {
    this.staffWhoMayRefund()
    const tx = this.txHost.tx
    if ((await this.voids.importedOf(tx, ref)) !== null)
      return { refundableMinor: await this.voids.importedValue(tx, ref), refundSplit: NO_SPLIT }
    const { orderId } = await this.voids.saleOf(tx, ref)
    const refundableMinor =
      (await this.voids.refundable(tx, ref)) ?? (await this.refunds.refundableOfOrder(tx, orderId))
    if (amountMinor !== undefined && amountMinor > refundableMinor) throw tooLarge(refundableMinor)
    const { gatewayMinor, cashMinor, terminalMinor, creditMinor } = await this.refunds.splitOfOrder(tx, {
      orderId,
      amountMinor: amountMinor ?? refundableMinor,
    })
    return { refundableMinor, refundSplit: { gatewayMinor, cashMinor, terminalMinor, creditMinor } }
  }

  private async voided(ref: HoldingRef, body: VoidHoldingDto, amountMinor: number | null): Promise<RefundDto[]> {
    const staff = this.staffWhoMayRefund()
    requireRefundTarget(this.centres.modules(), body.target)
    const tx = this.txHost.tx
    const sale = await this.voids.saleOf(tx, ref)
    await this.orders.lockOrders(tx, [sale.orderId])
    // After the lock, so a parallel double tap waits and finds the first answer.
    const replay = await this.rowsOf(tx, body.clientRequestId, sale.orderId)
    if (replay.length > 0) return replay.map((row) => this.mapper.mapRefundToDto(row))
    await this.voids.refundable(tx, ref)
    if (amountMinor !== null) {
      const refundableMinor = await this.refunds.refundableOfOrder(tx, sale.orderId)
      if (amountMinor > refundableMinor) throw tooLarge(refundableMinor)
    }
    const actor = { kind: ActorKind.staff, staffId: staff.staffMemberId }
    // Credit before the holding, as every path that takes both: the refund below may land on credit.
    const holder = await tx.customerProfile.findUniqueOrThrow({
      where: { id: sale.customerProfileId },
      select: { mergedIntoId: true },
    })
    await this.credit.lock(tx, holder.mergedIntoId ?? sale.customerProfileId)
    const refundMinor = await this.voids.void(tx, ref, sale, {
      amountMinor,
      actor,
      updatedBy: staff.userAccountId,
      now: new Date(),
    })
    const outcome = await this.refunds.request(
      tx,
      {
        orderId: sale.orderId,
        bookingId: null,
        amountMinor: refundMinor,
        target: body.target,
        reason: body.reason,
        note: body.note ?? null,
        initiator: 'staff',
        staffId: staff.staffMemberId,
        updatedBy: staff.userAccountId,
        clientRequestId: body.clientRequestId,
      },
      actor,
    )
    if (outcome === 'unsupported')
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.REFUND_UNAVAILABLE,
        'This holding cannot be refunded that way.',
      )
    const rows = await this.rowsOf(tx, body.clientRequestId, sale.orderId)
    // Last in the transaction: the number's row stays locked until commit (payments design §6).
    await this.refunds.issueDocumentsOf(tx, rows)
    return rows.map((row) => this.mapper.mapRefundToDto(row))
  }

  private rowsOf(tx: TenantTx, clientRequestId: string, orderId: string) {
    return tx.refund.findMany({
      where: { clientRequestId: { startsWith: clientRequestId }, orderId },
      include: REFUND_INCLUDE,
      orderBy: { id: 'asc' },
    })
  }

  private staffWhoMayRefund(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A void needs a staff actor (Access.staff).')
    assertMayRefund(staff)
    return staff
  }
}
