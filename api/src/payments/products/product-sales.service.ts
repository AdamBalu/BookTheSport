import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, OrderLineKind, ProductKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { HoldingVoucherStateEnum } from '../../products/holdings/holdings.enum'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { ProductSalesService } from '../../products/sales/product-sales.service'
import { VoucherIssuer } from '../../products/vouchers/voucher-issuer.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { RecordedPaymentsDto } from '../desk/desk-payments.dto'
import { DeskTenderEnum } from '../desk/desk-payments.enum'
import { DeskPaymentsService, requestIdReused } from '../desk/desk-payments.service'
import { ProductSaleDto, ProductSaleTenderEnum, RecordProductSaleDto } from './product-sales.dto'

const DESK_TENDER: Record<ProductSaleTenderEnum, DeskTenderEnum> = {
  [ProductSaleTenderEnum.CASH]: DeskTenderEnum.CASH,
  [ProductSaleTenderEnum.CARD_TERMINAL]: DeskTenderEnum.CARD_TERMINAL,
  [ProductSaleTenderEnum.CREDIT]: DeskTenderEnum.CREDIT,
}

/**
 * `POST /reception/product-sales` (passes design §8.3): one transaction, paid on the spot, so no unpaid product exists. A
 * write about a person, so `LIVE_PROFILE` applies, and no online rule does. `fulfil` comes before the money, because the
 * desk's `record` refuses what isn't outstanding, and the credit account's lock comes before `fulfil`, as on every path
 * that takes both. A repeat of the request id answers the first sale. A voucher is prepared after the commit, so the desk
 * can print it at once; if that fails the sale stands and the worker prepares it.
 */
@Injectable()
export class DeskProductSalesService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly profiles: CustomerProfileLock,
    private readonly sales: ProductSalesService,
    private readonly holdings: HoldingsService,
    private readonly desk: DeskPaymentsService,
    private readonly credit: CreditService,
    private readonly audit: AuditService,
    private readonly centres: CentreContextStore,
    private readonly tenantDb: TenantDb,
    private readonly issuer: VoucherIssuer,
    private readonly logger: CustomLogger,
  ) {}

  async sell(body: RecordProductSaleDto, ip: string): Promise<ProductSaleDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A desk sale needs a resolved centre.')
    const sale = await this.tenantDb.run(centre.id, () => this.sold(body, ip))
    if (sale.voucher?.state !== HoldingVoucherStateEnum.PREPARING) return sale
    try {
      await this.issuer.prepare(centre.id, sale.voucher.id)
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        `A voucher sold at the desk could not be prepared: ${err instanceof Error ? err.message : String(err)}`,
        err,
      )
      return sale
    }
    return this.tenantDb.run(centre.id, () => this.answer(sale.orderId, sale.payments))
  }

  private async sold(body: RecordProductSaleDto, ip: string): Promise<ProductSaleDto> {
    const tx = this.txHost.tx
    const staff = this.staff()
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`product-sale:${body.clientRequestId}`}, 0))`
    const first = await tx.paymentPart.findFirst({
      where: { payment: { clientRequestId: body.clientRequestId } },
      select: {
        orderId: true,
        orderDuePartId: true,
        payment: { select: { customerProfileId: true } },
        order: { select: { lines: { where: { kind: OrderLineKind.product }, select: { productId: true } } } },
      },
    })
    if (first) {
      // Anything but the same customer's same product is no repeat: going on would deliver with nobody's money.
      if (
        first.payment.customerProfileId !== body.customerId ||
        !first.order.lines.some((line) => line.productId === body.productId)
      )
        throw requestIdReused()
      const replay = await this.desk.replayOf(tx, body.clientRequestId, [first.orderDuePartId])
      if (replay) return this.answer(first.orderId, replay)
    }
    await this.profiles.share(tx, body.customerId)
    await this.desk.assertCompanyComplete(tx)
    const product = await this.sales.sellable(tx, body.productId, 'soldAtDesk', this.centres.modules())
    if (body.tenders.reduce((sum, tender) => sum + tender.amountMinor, 0) !== product.priceMinor)
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH,
        'The tenders do not add up to the price.',
      )
    const byCredit = body.tenders.some(({ tender }) => tender === ProductSaleTenderEnum.CREDIT)
    if (byCredit && product.kind === ProductKind.gift_voucher)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
        'Credit does not buy a gift voucher.',
      )
    const now = new Date()
    const sold = await this.sales.createOrder(tx, {
      profileId: body.customerId,
      product,
      staffId: staff.staffMemberId,
      updatedBy: staff.userAccountId,
      now,
      ...(body.validFrom === undefined ? {} : { validFrom: body.validFrom }),
    })
    if (byCredit) await this.credit.lock(tx, body.customerId)
    await this.sales.fulfil(tx, {
      orderId: sold.orderId,
      lineId: sold.lineId,
      terms: sold.terms,
      actor: { kind: ActorKind.staff, staffId: staff.staffMemberId },
      now,
    })
    await this.audit.record(tx, {
      entityType: 'ProductSale',
      entityId: sold.orderId,
      oldValues: null,
      newValues: {
        productId: product.id,
        kind: product.kind,
        priceMinor: product.priceMinor,
        orderId: sold.orderId,
        validFrom: body.validFrom ?? null,
      },
      anchors: { customerProfileId: body.customerId },
    })
    const payments = await this.desk.record(
      {
        clientRequestId: body.clientRequestId,
        items: [{ duePartId: sold.duePartId, bookingId: null, amountMinor: sold.amountMinor }],
        tenders: body.tenders.map(({ tender, amountMinor, tenderedMinor }) => ({
          tender: DESK_TENDER[tender],
          amountMinor,
          ...(tenderedMinor === undefined ? {} : { tenderedMinor }),
        })),
      },
      ip,
    )
    return this.answer(sold.orderId, payments)
  }

  private async answer(orderId: string, payments: RecordedPaymentsDto): Promise<ProductSaleDto> {
    return { orderId, payments, ...(await this.holdings.ofOrder(orderId)) }
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk sale needs a staff actor (Access.staff).')
    return staff
  }
}
