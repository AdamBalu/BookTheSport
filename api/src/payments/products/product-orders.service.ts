import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, Product, ProductKind } from '../../../generated/prisma'
import { BookingDepositService } from '../../booking/bookings/booking-deposit.service'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ConsentService } from '../../customer/consent.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ProductKindEnum } from '../../products/holdings/holdings.enum'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { ProductSalesService } from '../../products/sales/product-sales.service'
import { BillingService } from '../../sales/billing/billing.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { OrderPayment, PaymentsService } from '../payments.service'
import { MyShopProductDto, ProductOrderReqDto, ProductOrderStartDto } from './product-sales.dto'

/** What the gateway takes as a payment's label. */
const LABEL_MAX = 16

const drawable = (spendableMinor: number, product: { priceMinor: number; isVoucher: boolean }): number =>
  product.isVoucher ? 0 : Math.min(spendableMinor, product.priceMinor)

/**
 * `POST /me/product-orders` (passes design §8.3, credit design §8.6). In the usual case, the order and the `created`
 * payment, then the gateway outside any transaction; nothing posts and no holding exists until `PAID`, when
 * `PaymentConfirmer` fulfils the order, so an order never paid owes nothing and shows nowhere. With credit beside the
 * gateway, the same with the draw reserved on the payment. Credit covering the whole price needs no gateway: the holding
 * and the spend in one transaction. The price is the server's (XC-8), and `createOrder` refuses what is off sale.
 */
@Injectable()
export class ProductOrdersService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly centres: CentreContextStore,
    private readonly payments: PaymentsService,
    private readonly sales: ProductSalesService,
    private readonly holdings: HoldingsService,
    private readonly consents: ConsentService,
    private readonly company: CompanyService,
    private readonly credit: CreditService,
    private readonly creditSpend: CreditSpendService,
    private readonly deposits: BookingDepositService,
    private readonly billing: BillingService,
  ) {}

  /**
   * `GET /me/products`: what the caller can buy online. Where the centre takes no online payment, what credit pays whole
   * (§8.3), since that needs no gateway. The figures are the ones `start` will compare against.
   */
  async getShop(): Promise<MyShopProductDto[]> {
    const tx = this.txHost.tx
    const profileId = await this.holdings.requireOwnProfile()
    const gatewayOffered = (await tx.paymentGatewayAccount.count({ where: { archivedAt: null } })) > 0
    const { spendableMinor } = await this.deposits.spendableOnline(tx, profileId, new Date())
    const products = await this.holdings.getShop(profileId)
    return products.flatMap((product) => {
      const creditDrawMinor = drawable(spendableMinor, {
        priceMinor: product.priceMinor,
        isVoucher: product.kind === ProductKindEnum.GIFT_VOUCHER,
      })
      return gatewayOffered || creditDrawMinor === product.priceMinor
        ? [Object.assign(product, { creditDrawMinor, gatewayOffered })]
        : []
    })
  }

  async start(body: ProductOrderReqDto): Promise<ProductOrderStartDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A product order ran without a resolved centre.')
    const { credit } = body
    const paidWhole =
      credit === undefined
        ? null
        : await this.tenantDb.run(centre.id, (tx) => this.payWholeByCredit(tx, body, credit.expectedMinor))
    if (paidWhole !== null) return { paymentId: paidWhole, redirectUrl: null, fulfilled: true }
    const { paymentId, redirectUrl } = await this.payments.startForOrder((tx) => this.orderForGateway(tx, body))
    return { paymentId, redirectUrl, fulfilled: false }
  }

  /**
   * Credit alone, when that is what the customer was shown; null otherwise, and nothing is written. Credit's lock, then
   * the holding, then the spend, as at `PAID`. The receipt comes last, because the number series stands after the account
   * (credit design §6). A different figure than the customer saw is 409 CREDIT_CHANGED, so no money moves on a stale tap.
   */
  private async payWholeByCredit(
    tx: TenantTx,
    body: ProductOrderReqDto,
    expectedMinor: number,
  ): Promise<string | null> {
    const { profileId, accountId } = await this.payments.payingCaller(tx)
    const product = await this.sales.sellable(tx, body.productId, 'soldOnline')
    this.assertCreditBuys(product)
    if (expectedMinor !== product.priceMinor) return null
    await this.consents.acceptTerms(
      { centreId: product.centreId, customerProfileId: profileId },
      body.acceptTermsVersion,
    )
    if (!(await this.company.isComplete(tx)))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.COMPANY_INCOMPLETE,
        'Fill in the company details and the number series first.',
      )
    const now = new Date()
    const { orderId, lineId, duePartId, amountMinor } = await this.sales.createOrder(tx, {
      profileId,
      product,
      staffId: null,
      updatedBy: accountId,
      now,
    })
    await this.lockedDraw(tx, profileId, product, expectedMinor, now)
    const actor = { kind: ActorKind.customer, staffId: null }
    await this.sales.fulfil(tx, { orderId, lineId, actor, now })
    const payment = await this.creditSpend.spendOnline(tx, {
      profileId,
      parts: [{ orderId, orderDuePartId: duePartId, bookingId: null, amountMinor }],
      amountMinor,
      actor,
      updatedBy: accountId,
      clientRequestId: null,
      paidAt: now,
    })
    await this.billing.issueReceipt(tx, payment)
    return payment.id
  }

  /** The order, and what the gateway is asked for: the price less a reserved draw (credit design §2.4). */
  private async orderForGateway(tx: TenantTx, body: ProductOrderReqDto): Promise<OrderPayment> {
    const { productId, channel, acceptTermsVersion, credit } = body
    const now = new Date()
    const { profileId, accountId } = await this.payments.payingCaller(tx)
    await this.payments.assertPayerReachable(
      tx,
      profileId,
      'The payment gateway needs an e-mail or a phone number. Add one to your profile, or buy at the reception.',
    )
    // Before the draw is read: the customer's own live payment reserves credit, and that is not a changed figure.
    if (credit === undefined) await this.payments.lockPayer(tx, profileId)
    else await this.payments.assertNoLiveOrderPayment(tx, profileId, now)
    const product = await this.sales.sellable(tx, productId, 'soldOnline')
    const { centreId } = product
    await this.consents.acceptTerms({ centreId, customerProfileId: profileId }, acceptTermsVersion)
    const { orderId, duePartId, amountMinor } = await this.sales.createOrder(tx, {
      profileId,
      product,
      staffId: null,
      updatedBy: accountId,
      now,
    })
    const creditReservedMinor =
      credit === undefined ? 0 : await this.lockedDraw(tx, profileId, product, credit.expectedMinor, now)
    const gatewayMinor = amountMinor - creditReservedMinor
    return {
      profileId,
      updatedBy: accountId,
      parts: [{ orderId, orderDuePartId: duePartId, bookingId: null, amountMinor: gatewayMinor }],
      amountMinor: gatewayMinor,
      creditReservedMinor,
      label: product.name.slice(0, LABEL_MAX).trim(),
      channel,
    }
  }

  /** What credit draws, under its lock: all of what it may, or 409 CREDIT_CHANGED [drawMinor] (credit design §2.4, §2.5). */
  private async lockedDraw(
    tx: TenantTx,
    profileId: string,
    product: Product,
    expectedMinor: number,
    now: Date,
  ): Promise<number> {
    await this.credit.lock(tx, profileId)
    const { spendableMinor } = await this.deposits.spendableOnline(tx, profileId, now)
    const drawMinor = drawable(spendableMinor, {
      priceMinor: product.priceMinor,
      isVoucher: product.kind === ProductKind.gift_voucher,
    })
    if (drawMinor !== expectedMinor)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CREDIT_CHANGED,
        'What credit can pay has changed since it was shown.',
        [String(drawMinor)],
      )
    return drawMinor
  }

  private assertCreditBuys(product: Product): void {
    if (product.kind === ProductKind.gift_voucher)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE,
        'Credit does not buy a gift voucher.',
      )
  }
}
