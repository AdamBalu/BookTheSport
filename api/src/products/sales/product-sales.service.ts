import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DuePartPurpose, OrderLineKind, Prisma, Product, ProductKind } from '../../../generated/prisma'
import { fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { GroupMembershipsService } from '../../pricing/customer-groups/group-memberships.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { saleEntries } from '../../sales/ledger/product-postings'
import { OrdersService } from '../../sales/orders/orders.service'
import { CentreModuleSet } from '../../tenancy/centre-modules'
import { issueMembership } from '../memberships/membership-issue'
import { issuePass } from '../passes/pass-issue'
import { issueVoucher } from '../vouchers/voucher-issue'
import {
  assertStartChoice,
  isOnSale,
  IssuedProduct,
  notOnSale,
  requireKind,
  SOLD_PRODUCT,
  SoldTerms,
  soldTermsIn,
  soldTermsOf,
  validUntilOf,
  withSoldTerms,
} from './sold-product'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']
type Posting = Parameters<LedgerService['post']>[1]
type SoldHolding = Parameters<typeof saleEntries>[0]['holding']

/** Why money that has arrived can't be turned into what it was for. */
export type UndeliverableReason = 'PRODUCT_ENDED_AT_PAID' | 'GROUP_OVERLAP_AT_PAID' | 'BUYER_ERASED_AT_PAID'

/** What `fulfil` and the check before it read of a product line. */
const LINE_TO_FULFIL = {
  uid: true,
  amountMinor: true,
  passes: { select: { id: true } },
  memberships: { select: { id: true } },
  giftVouchers: { select: { id: true } },
  product: { include: SOLD_PRODUCT },
  order: {
    select: {
      currency: true,
      customerProfileId: true,
      updatedBy: true,
      customerProfile: { select: { anonymisedAt: true } },
      centre: { select: { timezone: true } },
      dueParts: { where: { purpose: DuePartPurpose.charge }, select: { id: true } },
    },
  },
} satisfies Prisma.OrderLineSelect

/**
 * A sale's order and its fulfilment (passes design §8.2). `createOrder` posts nothing, so an order that never gets paid
 * owes nothing and shows nowhere. `fulfil` runs inside the money's transaction, before the money (PV4), and is
 * exactly-once through the holding's unique order line. Takes the caller's transaction and reads the centre from the
 * order: a payment's notification has no request to resolve one from.
 */
@Injectable()
export class ProductSalesService {
  constructor(
    private readonly orders: OrdersService,
    private readonly ledger: LedgerService,
    private readonly groups: GroupMembershipsService,
  ) {}

  /** The product a channel sells, by id. Off this channel reads like any product not on sale; `createOrder` checks the rest. */
  async sellable(
    tx: TenantTx,
    productId: string,
    channel: 'soldOnline' | 'soldAtDesk',
    modules: CentreModuleSet,
  ): Promise<Product> {
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId } })
    requireKind(modules, product.kind)
    if (!product[channel]) throw notOnSale()
    return product
  }

  /**
   * The order, one `product` line named and priced as sold, one `charge` part due now. Refused with 409
   * `PRODUCT_NOT_ON_SALE` when it can't be sold today, or with a `VALID_FROM_*` code when the start chosen for it can't
   * be: only staff sell, so a sale with no staff id is the customer's choice. Which channel sells it is the caller's check.
   */
  async createOrder(
    tx: TenantTx,
    input: {
      profileId: string
      product: Product
      staffId: string | null
      updatedBy: string | null
      now: Date
      validFrom?: LocalDate
    },
  ): Promise<{ orderId: string; lineId: string; duePartId: string; amountMinor: number; terms: SoldTerms }> {
    const { profileId, now } = input
    const product = await tx.product.findUniqueOrThrow({ where: { id: input.product.id }, include: SOLD_PRODUCT })
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: product.centreId },
      select: { currency: true, timezone: true },
    })
    const today = todayIn(centre.timezone, now)
    if (!isOnSale(product, today)) throw notOnSale()
    const validFrom = input.validFrom ?? null
    if (validFrom !== null) assertStartChoice(product, validFrom, today, input.staffId === null ? 'customer' : 'staff')
    if (product.grantsGroupId !== null && (await this.groups.hasOpenEnded(tx, profileId, product.grantsGroupId)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.GROUP_MEMBERSHIP_OVERLAP,
        'This customer already holds the group for part of that time.',
      )
    const order = await this.orders.createProductOrder(tx, {
      centreId: product.centreId,
      payerProfileId: profileId,
      currency: centre.currency,
      createdByStaffId: input.staffId,
      productId: product.id,
      label: product.name,
      amountMinor: product.priceMinor,
      vatRateBp: product.vatRateBp,
      dueAt: now,
      updatedBy: input.updatedBy,
    })
    return { ...order, amountMinor: product.priceMinor, terms: soldTermsOf(product, validFrom) }
  }

  /** Whether the order's product line already has its holding. */
  async delivered(tx: TenantTx, orderId: string): Promise<boolean> {
    const line = await tx.orderLine.findFirst({
      where: { orderId, kind: OrderLineKind.product },
      select: {
        passes: { select: { id: true } },
        memberships: { select: { id: true } },
        giftVouchers: { select: { id: true } },
      },
    })
    return line !== null && line.passes.length + line.memberships.length + line.giftVouchers.length > 0
  }

  /** What a gateway payment froze when it started: the terms `undeliverable` and `fulfil` read at `PAID`. */
  termsIn(snapshot: Prisma.JsonValue): SoldTerms | null {
    return soldTermsIn(snapshot)
  }

  /**
   * Why a line whose money has arrived can no longer be delivered, or null. The gateway's `PAID` can come any time after
   * the start, and the money must then go back rather than wait on a `fulfil` that fails for good: a product whose fixed
   * end has passed (a pass fails its window's CHECK, a voucher would be born expired), a group row with no end that came
   * meanwhile, a buyer erased meanwhile. The caller has locked the order.
   */
  async undeliverable(
    tx: TenantTx,
    input: { orderId: string; lineId: string; terms: SoldTerms | null; now: Date },
  ): Promise<UndeliverableReason | null> {
    const { orderId, lineId, terms, now } = input
    const line = await tx.orderLine.findFirstOrThrow({
      where: { uid: lineId, orderId, kind: OrderLineKind.product },
      select: LINE_TO_FULFIL,
    })
    if (line.passes.length + line.memberships.length + line.giftVouchers.length > 0 || !line.product) return null
    const { validUntilDate, grantsGroupId } = withSoldTerms(line.product, terms)
    if (validUntilDate !== null && toLocalDate(validUntilDate) < todayIn(line.order.centre.timezone, now))
      return 'PRODUCT_ENDED_AT_PAID'
    if (line.order.customerProfile.anonymisedAt !== null) return 'BUYER_ERASED_AT_PAID'
    return grantsGroupId !== null && (await this.groups.hasOpenEnded(tx, line.order.customerProfileId, grantsGroupId))
      ? 'GROUP_OVERLAP_AT_PAID'
      : null
  }

  /**
   * The holding, then the charge (design §3). Delivered even if the product has been archived or edited meanwhile: the
   * customer paid for what they were shown, which is `terms` where the sale froze them. The order's lock makes a second
   * caller wait, so it reads the first one's holding and answers `already` rather than failing on the unique line and
   * rolling back the money.
   */
  async fulfil(
    tx: TenantTx,
    input: { orderId: string; lineId: string; terms?: SoldTerms | null; actor: Posting['actor']; now: Date },
  ): Promise<'fulfilled' | 'already'> {
    const { orderId, lineId, actor, now } = input
    await this.orders.lockOrders(tx, [orderId])
    const line = await tx.orderLine.findFirstOrThrow({
      where: { uid: lineId, orderId, kind: OrderLineKind.product },
      select: LINE_TO_FULFIL,
    })
    if (line.passes.length + line.memberships.length + line.giftVouchers.length > 0) return 'already'
    const [part] = line.order.dueParts
    if (!line.product || !part) throw new Error('A product line has its product, and its order a charge part.')
    const holding = await this.issue(tx, withSoldTerms(line.product, input.terms ?? null), {
      lineId: line.uid,
      amountMinor: line.amountMinor,
      profileId: line.order.customerProfileId,
      currency: line.order.currency,
      today: todayIn(line.order.centre.timezone, now),
      updatedBy: line.order.updatedBy,
    })
    const sale = saleEntries({ orderId, orderDuePartId: part.id, holding, amountMinor: line.amountMinor })
    await this.ledger.post(tx, { ...sale, actor, occurredAt: now })
    return 'fulfilled'
  }

  private async issue(
    tx: TenantTx,
    product: IssuedProduct,
    sold: {
      lineId: string
      amountMinor: number
      profileId: string
      currency: Parameters<typeof issueVoucher>[1]['currency']
      today: string
      updatedBy: string | null
    },
  ): Promise<SoldHolding> {
    const { centreId } = product
    const { lineId, amountMinor, profileId, today } = sold
    // A chosen day stands even when the money comes after it: the customer paid in time.
    const start = product.chosenStart ?? today
    switch (product.kind) {
      case ProductKind.pass:
        return {
          kind: 'pass',
          passId: await issuePass(tx, {
            centreId,
            productId: product.id,
            holderProfileId: profileId,
            orderLineId: lineId,
            membershipId: null,
            validFrom: fromLocalDate(start),
            validUntil: validUntilOf(product, start),
            priceMinor: amountMinor,
            allowances: product.items,
          }),
        }
      case ProductKind.gift_voucher:
        return {
          kind: 'gift_voucher',
          voucherId: await issueVoucher(tx, {
            centreId,
            productId: product.id,
            orderLineId: lineId,
            purchaserProfileId: profileId,
            faceValueMinor: amountMinor,
            currency: sold.currency,
            validUntil: validUntilOf(product, today),
          }),
        }
      case ProductKind.membership:
        await issueMembership(tx, this.groups, {
          product,
          profileId,
          orderLineId: lineId,
          from: start,
          updatedBy: sold.updatedBy,
        })
        return { kind: 'membership' }
    }
  }
}
