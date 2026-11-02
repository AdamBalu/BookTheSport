import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, PaymentStatus, Prisma, Product, ProductKind } from '../../../generated/prisma'
import { BookingDepositService } from '../../booking/bookings/booking-deposit.service'
import { CompanyService } from '../../centre/company/company.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ConsentService } from '../../customer/consent.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { ShopProductDto } from '../../products/holdings/holdings.dto'
import { ProductKindEnum } from '../../products/holdings/holdings.enum'
import { HoldingsService } from '../../products/holdings/holdings.service'
import { ProductSalesService } from '../../products/sales/product-sales.service'
import { BillingService } from '../../sales/billing/billing.service'
import { CreditService } from '../../sales/credit/credit.service'
import { CreditSpendService } from '../../sales/credit/credit-spend.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AnsweredOrder, OrderPayment, PaymentsService } from '../payments.service'
import { MyShopProductDto, ProductOrderReqDto, ProductOrderStartDto } from './product-sales.dto'

/** What the gateway takes as a payment's label. */
const LABEL_MAX = 16
/** How long a parallel repeat waits for the first request to reach the gateway: past that, the same payment with no page. */
const GATEWAY_WAIT_MS = 15_000
const GATEWAY_POLL_MS = 200

type Caller = Awaited<ReturnType<PaymentsService['payingCaller']>>

const drawable = (spendableMinor: number, product: { priceMinor: number; isVoucher: boolean }): number =>
  product.isVoucher ? 0 : Math.min(spendableMinor, product.priceMinor)

/**
 * `POST /me/product-orders` (passes design §8.3, credit design §8.6). In the usual case, the order and the `created`
 * payment, then the gateway outside any transaction; nothing posts and no holding exists until `PAID`, when
 * `PaymentConfirmer` fulfils the order, so an order never paid owes nothing and shows nowhere. With credit beside the
 * gateway, the same with the draw reserved on the payment. Credit covering the whole price needs no gateway: the holding
 * and the spend in one transaction. The price is the server's (XC-8), and `createOrder` refuses what is off sale. A
 * repeat of `clientRequestId` answers the first payment on all three, so a double tap buys one thing.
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
   * (§8.3), since that needs no gateway. The figures are the ones `start` will compare against. With Online platby off
   * nothing: `POST /me/product-orders` is that module's, and the screen falls back on what the desk sells.
   */
  async getShop(): Promise<MyShopProductDto[]> {
    const tx = this.txHost.tx
    const profileId = await this.holdings.requireOwnProfile()
    const modules = this.centres.modules()
    if (!modules.onlinePayments) return []
    const gatewayOffered = (await tx.paymentGatewayAccount.count({ where: { archivedAt: null } })) > 0
    const { spendableMinor } = modules.credit
      ? await this.deposits.spendableOnline(tx, profileId, new Date())
      : { spendableMinor: 0 }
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

  /**
   * `GET /me/products/at-desk`: where the centre takes no online payment, what can be bought at the reception, to read
   * (G-V6). Nothing where a gateway is: there the account sells what is on sale online, and only that. A gateway with
   * Online platby off is no gateway here, as `getShop` then sells nothing (centre modules design §7.3).
   */
  async getDeskShop(): Promise<ShopProductDto[]> {
    const gateways = await this.txHost.tx.paymentGatewayAccount.count({ where: { archivedAt: null } })
    return gateways > 0 && this.centres.modules().onlinePayments ? [] : this.holdings.getDeskShop()
  }

  async start(body: ProductOrderReqDto): Promise<ProductOrderStartDto> {
    const started = await this.payments.startOrAnswer<ProductOrderStartDto>((tx) => this.written(tx, body))
    if (!('answered' in started))
      return { paymentId: started.paymentId, redirectUrl: started.redirectUrl, fulfilled: false }
    return started.answered.redirectUrl === null && !started.answered.fulfilled
      ? this.withGatewayPage(started.answered)
      : started.answered
  }

  /**
   * The request's lock first, held to the commit, so a parallel repeat waits and then finds the payment, as at the desk
   * (`product-sale:`). Then a replay; then a debt, which refuses every way of paying; then credit alone, when that is what the customer was shown; else the gateway.
   */
  private async written(
    tx: TenantTx,
    body: ProductOrderReqDto,
  ): Promise<OrderPayment | AnsweredOrder<ProductOrderStartDto>> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`product-order:${body.clientRequestId}`}, 0))`
    const caller = await this.payments.payingCaller(tx)
    const replay = await this.replayOf(tx, body.clientRequestId, caller.profileIds)
    if (replay !== null) return { answered: replay }
    await this.deposits.assertNoDebt(tx, caller.profileId, new Date())
    const product = await this.sales.sellable(tx, body.productId, 'soldOnline', this.centres.modules())
    if (body.credit !== undefined) {
      requireModule(this.centres.modules(), CentreModuleEnum.CREDIT)
      this.assertCreditBuys(product)
    }
    if (body.credit?.expectedMinor === product.priceMinor) {
      const paymentId = await this.payWholeByCredit(tx, body, product, caller)
      return { answered: { paymentId, redirectUrl: null, fulfilled: true } }
    }
    return this.orderForGateway(tx, body, product, caller)
  }

  /** The payment this request already made: its gateway page only while it can still be paid there. */
  private async replayOf(
    tx: TenantTx,
    clientRequestId: string,
    profileIds: readonly string[],
  ): Promise<ProductOrderStartDto | null> {
    const payment = await tx.payment.findFirst({
      where: { clientRequestId, customerProfileId: { in: [...profileIds] } },
      select: { id: true, status: true, redirectUrl: true, parts: { select: { orderId: true }, take: 1 } },
    })
    if (payment === null) return null
    const [part] = payment.parts
    return {
      paymentId: payment.id,
      redirectUrl: payment.status === PaymentStatus.pending ? payment.redirectUrl : null,
      fulfilled: part !== undefined && (await this.sales.delivered(tx, part.orderId)),
    }
  }

  /**
   * A parallel repeat can find the payment while the first request is still at the gateway. It waits outside any
   * transaction for what the first one stores, so whichever answer the page reads first can take the customer there.
   */
  private async withGatewayPage(answer: ProductOrderStartDto): Promise<ProductOrderStartDto> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A product order ran without a resolved centre.')
    for (let waited = 0; waited < GATEWAY_WAIT_MS; waited += GATEWAY_POLL_MS) {
      const payment = await this.tenantDb.run(centre.id, (tx) =>
        tx.payment.findUniqueOrThrow({
          where: { id: answer.paymentId },
          select: { status: true, redirectUrl: true },
        }),
      )
      if (payment.status !== PaymentStatus.created)
        return Object.assign(answer, {
          redirectUrl: payment.status === PaymentStatus.pending ? payment.redirectUrl : null,
        })
      await new Promise((resolve) => setTimeout(resolve, GATEWAY_POLL_MS))
    }
    return answer
  }

  /**
   * Credit's lock, then the holding, then the spend, as at `PAID`. The receipt comes last, because the number series
   * stands after the account (credit design §6). A different figure than the customer saw is 409 CREDIT_CHANGED, so no
   * money moves on a stale tap.
   */
  private async payWholeByCredit(
    tx: TenantTx,
    body: ProductOrderReqDto,
    product: Product,
    caller: Caller,
  ): Promise<string> {
    const { profileId, accountId } = caller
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
    const { orderId, lineId, duePartId, amountMinor, terms } = await this.sales.createOrder(tx, {
      profileId,
      product,
      staffId: null,
      updatedBy: accountId,
      now,
      ...(body.validFrom === undefined ? {} : { validFrom: body.validFrom }),
    })
    await this.lockedDraw(tx, profileId, product, product.priceMinor, now)
    const actor = { kind: ActorKind.customer, staffId: null }
    await this.sales.fulfil(tx, { orderId, lineId, terms, actor, now })
    const payment = await this.creditSpend.spendOnline(tx, {
      profileId,
      parts: [{ orderId, orderDuePartId: duePartId, bookingId: null, amountMinor }],
      amountMinor,
      actor,
      updatedBy: accountId,
      clientRequestId: body.clientRequestId,
      paidAt: now,
    })
    await this.billing.issueReceipt(tx, payment)
    return payment.id
  }

  /** The order, and what the gateway is asked for: the price less a reserved draw (credit design §2.4). */
  private async orderForGateway(
    tx: TenantTx,
    body: ProductOrderReqDto,
    product: Product,
    { profileId, accountId }: Caller,
  ): Promise<OrderPayment> {
    const { channel, acceptTermsVersion, credit, clientRequestId } = body
    const now = new Date()
    await this.payments.assertPayerReachable(
      tx,
      profileId,
      'The payment gateway needs an e-mail or a phone number. Add one to your profile, or buy at the reception.',
    )
    // Before the draw is read: the customer's own live payment reserves credit, and that is not a changed figure.
    if (credit === undefined) await this.payments.lockPayer(tx, profileId)
    else await this.payments.assertNoLiveOrderPayment(tx, profileId, now)
    const { centreId } = product
    await this.consents.acceptTerms({ centreId, customerProfileId: profileId }, acceptTermsVersion)
    const { orderId, duePartId, amountMinor, terms } = await this.sales.createOrder(tx, {
      profileId,
      product,
      staffId: null,
      updatedBy: accountId,
      now,
      ...(body.validFrom === undefined ? {} : { validFrom: body.validFrom }),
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
      clientRequestId,
      checkoutSnapshot: { soldTerms: terms } as unknown as Prisma.InputJsonValue,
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
