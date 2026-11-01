import { INestApplication } from '@nestjs/common'

import { Product } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { inCentre, OwnerTx } from '../utils/centre.utils'

export const JIH = CENTRE_IDS.jih
const SYSTEM = { kind: 'system', staffId: null } as const
const ACT = CATALOGUE_IDS.activities

/** Writes products directly and sells them through `ProductSalesService`, until V7 and V9 give the sale routes. */
export function saleFixtures(app: INestApplication, db: ExtendedPrismaClient) {
  const sales = app.get(ProductSalesService)
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const base = { centreId: JIH, updatedBy: 'seed', soldOnline: true, soldAtDesk: true }
  let groups = 0

  /** Mix 8 at 1 800 Kč: 5 Squash, 3 Tenis, valid 6 months. */
  const mix8 = (data: Partial<Product> = {}): Promise<Product> =>
    onJih((tx) =>
      tx.product.create({
        data: {
          ...base,
          kind: 'pass',
          name: 'Mix 8',
          priceMinor: 180_000,
          vatRateBp: 2100,
          validityMonths: 6,
          ...data,
          items: {
            create: [
              { activityId: ACT.squash, uses: 5, minutesPerUse: 60 },
              { activityId: ACT.tenis, uses: 3, minutesPerUse: 60 },
            ],
          },
        },
      }),
    )

  const voucher = (data: Partial<Product> = {}): Promise<Product> =>
    onJih((tx) =>
      tx.product.create({
        data: {
          ...base,
          kind: 'gift_voucher',
          name: 'Poukaz 1 000 Kč',
          priceMinor: 100_000,
          vatRateBp: 0,
          voucherValueMinor: 100_000,
          ...data,
        },
      }),
    )

  const membershipGroup = (): Promise<string> =>
    onJih(async (tx) => {
      groups += 1
      const group = await tx.customerGroup.create({
        data: {
          centreId: JIH,
          name: `Členové ${String(groups)}`,
          sortOrder: 100 + groups,
          joinRule: 'membership',
          validityKind: 'permanent',
          updatedBy: 'seed',
        },
        select: { id: true },
      })
      return group.id
    })

  /** One membership product, 12 months at 4 800 Kč, in its own group unless given one. */
  const membership = async (data: Partial<Product> = {}): Promise<Product> => {
    const grantsGroupId = data.grantsGroupId ?? (await membershipGroup())
    return onJih((tx) =>
      tx.product.create({
        data: {
          ...base,
          kind: 'membership',
          name: 'Členství roční',
          priceMinor: 480_000,
          vatRateBp: 2100,
          periodMonths: 12,
          ...data,
          grantsGroupId,
        },
      }),
    )
  }

  const order = (product: Product, profileId: string, now = new Date()) =>
    onJih((tx) => sales.createOrder(tx, { profileId, product, staffId: null, updatedBy: null, now }))

  const fulfil = (sold: { orderId: string; lineId: string }, now = new Date()) =>
    onJih((tx) => sales.fulfil(tx, { orderId: sold.orderId, lineId: sold.lineId, actor: SYSTEM, now }))

  /** The order and its fulfilment, as the money's transaction will do them. */
  const sell = async (product: Product, profileId: string, now = new Date()) => {
    const sold = await order(product, profileId, now)
    await fulfil(sold, now)
    return sold
  }

  /** What the shop asks before it offers anything online: a complete company and an active gateway account. */
  const sellsOnline = async () => {
    await seedDefaultNumberSeries(db)
    await onJih(async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
      await tx.paymentGatewayAccount.create({
        data: {
          centreId: JIH,
          provider: 'comgate',
          merchantId: 'shop-merchant',
          secretCiphertext: Buffer.from('not-a-secret'),
          keyRef: 'shop-key',
        },
      })
    })
  }

  return { onJih, mix8, voucher, membership, membershipGroup, order, fulfil, sell, sellsOnline }
}
