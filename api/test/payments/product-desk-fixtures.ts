import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { RECEPTION_PAYMENTS_PATH, RECEPTION_PRODUCT_SALES_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { voucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { VoucherIssuer } from '../../src/products/vouchers/voucher-issuer.service'
import { TestAppOptions } from '../create-app'
import { saleFixtures } from '../products/sale-fixtures'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

export const JIH = CENTRE_IDS.jih
export const SEVER = CENTRE_IDS.sever
export const SALES = centreUrl('jih', `/${RECEPTION_PRODUCT_SALES_PATH}`)
export const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)
export const CUSTOMER = PEOPLE_IDS.jihCustomer

export const completeCompany = (db: ExtendedPrismaClient, centreId: string) =>
  inCentre(db, centreId, async (tx) => {
    const fields = {
      legalName: 'Sportcentrum s.r.o.',
      ico: '87654321',
      addressLines: ['Hlavní 1'],
      country: 'CZ' as const,
      vatPayer: true,
    }
    await tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...fields }, update: fields })
  })

/** The real app with number series and companies, and the calls both desk suites share. */
export async function productDeskFixtures(options: TestAppOptions = {}) {
  const fixtures: OrderFixtures = await orderFixtures(options)
  const { app, db } = fixtures
  await seedDefaultNumberSeries(db)
  await completeCompany(db, JIH)
  await completeCompany(db, SEVER)
  const products = saleFixtures(app, db)
  const { onJih } = products
  let slot = 0

  /** `POST /reception/product-sales`, cash by default. */
  const sell = (
    product: Pick<Product, 'id' | 'priceMinor'>,
    options: {
      tenders?: object[]
      customerId?: string
      clientRequestId?: string
      identity?: TestUsername
      url?: string
    } = {},
  ) =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      .post(options.url ?? SALES)
      .set(getAuthHeader(options.identity ?? 'test-reception'))
      .send({
        clientRequestId: options.clientRequestId ?? randomUUID(),
        customerId: options.customerId ?? CUSTOMER,
        productId: product.id,
        tenders: options.tenders ?? [{ tender: 'cash', amountMinor: product.priceMinor }],
      })

  /** A voucher sold at the desk, with a code the test knows in place of the one only its PDF would hold. */
  const usableVoucher = async (code: string, data: Partial<Product> = {}) => {
    const product = await products.voucher(data)
    const prepare = jest.spyOn(VoucherIssuer.prototype, 'prepare').mockResolvedValue(false)
    const res = await sell(product).expect(201)
    prepare.mockRestore()
    const voucherId: string = res.body.voucher.id
    await onJih((tx) =>
      tx.giftVoucher.update({
        where: { id: voucherId },
        data: { codeHash: voucherCodeHash(code), codeLast4: code.slice(-4) },
      }),
    )
    return voucherId
  }

  /** A confirmed Squash booking of 60 minutes with its charge posted, each in a free hour of the fixture month. */
  const booking = async (totalMinor = 37000, profileId: string = CUSTOMER) => {
    slot += 1
    const { orderId, bookingId } = await fixtures.confirmedBooking(1 + Math.floor(slot / 12), slot % 12, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    return onJih(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileId } })
      await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profileId } })
      const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } })
      return { orderId, bookingId, duePartId: part.id }
    })
  }

  /** What each account of a kind holds: the sum of its entries, debit positive. */
  const balanceOf = (where: object) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: where },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })

  const close = () => app.close()

  return { ...products, sellUnpaid: products.sell, app: app, db, sell, usableVoucher, booking, balanceOf, close }
}
