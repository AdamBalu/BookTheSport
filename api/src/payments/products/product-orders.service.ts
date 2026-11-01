import { Injectable } from '@nestjs/common'

import { ConsentService } from '../../customer/consent.service'
import { ProductSalesService } from '../../products/sales/product-sales.service'
import { PaymentsService } from '../payments.service'
import { ProductOrderReqDto, ProductOrderStartDto } from './product-sales.dto'

/** What the gateway takes as a payment's label. */
const LABEL_MAX = 16

/**
 * `POST /me/product-orders` (passes design §8.3). The order and the `created` payment, then the gateway outside any
 * transaction. Nothing posts and no holding exists until `PAID`, when `PaymentConfirmer` fulfils the order, so an order
 * never paid owes nothing and shows nowhere. The price is the server's (XC-8), and `createOrder` refuses what is off sale.
 */
@Injectable()
export class ProductOrdersService {
  constructor(
    private readonly payments: PaymentsService,
    private readonly sales: ProductSalesService,
    private readonly consents: ConsentService,
  ) {}

  async start({ productId, channel, acceptTermsVersion }: ProductOrderReqDto): Promise<ProductOrderStartDto> {
    const { paymentId, redirectUrl } = await this.payments.startForOrder(async (tx) => {
      const { profileId, accountId } = await this.payments.payingCaller(tx)
      await this.payments.assertPayerReachable(
        tx,
        profileId,
        'The payment gateway needs an e-mail or a phone number. Add one to your profile, or buy at the reception.',
      )
      await this.payments.lockPayer(tx, profileId)
      const product = await this.sales.sellable(tx, productId, 'soldOnline')
      const { centreId } = product
      await this.consents.acceptTerms({ centreId, customerProfileId: profileId }, acceptTermsVersion)
      const { orderId, duePartId, amountMinor } = await this.sales.createOrder(tx, {
        profileId,
        product,
        staffId: null,
        updatedBy: accountId,
        now: new Date(),
      })
      return {
        profileId,
        updatedBy: accountId,
        parts: [{ orderId, orderDuePartId: duePartId, bookingId: null, amountMinor }],
        amountMinor,
        label: product.name.slice(0, LABEL_MAX).trim(),
        channel,
      }
    })
    return { paymentId, redirectUrl, fulfilled: false }
  }
}
