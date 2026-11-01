import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { BOOKING_PATH, BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH, PRICE_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { voucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { PaymentPostingService } from '../../src/sales/payments/payment-posting.service'
import { getAuthHeader } from '../utils/auth.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { court, JIH } from '../utils/my-bookings.utils'
import { AT_10, jih } from './code-fixtures'
import { saleFixtures } from './sale-fixtures'

const SQUASH = CATALOGUE_IDS.activities.squash

/** What a checkout may send of the tenders. */
export interface TenderChoice {
  passId?: string
  voucherCode?: string
  discountCode?: string
  benefitCards?: { providerId: string; cards: number }
}

/** The price answer's figures the specs read. */
export interface PriceBody {
  totalMinor: number
  remainderMinor: number
  fingerprint: string
  pass: { usesNeeded: number; coveredMinor: number; remainderMinor: number; remaining: number } | null
  voucher: { amountMinor: number; availableMinor: number; remainingAfterMinor: number; reservedMinor: number } | null
  benefit: { remainderMinor: number } | null
  checkout: {
    remainderMethods: string[]
    passOffers: { passId: string; remaining: number }[]
    voucherAccepted: boolean
    credit: { balanceMinor: number; drawMinor: number } | null
  }
}

/** Sells holdings and walks a checkout with tenders through the routes. */
export function tenderFixtures(app: INestApplication, db: ExtendedPrismaClient) {
  const sales = saleFixtures(app, db)
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()

  const completeCompany = async () => {
    const fields = {
      legalName: 'Sportcentrum s.r.o.',
      ico: '87654321',
      addressLines: ['Hlavní 1'],
      country: 'CZ' as const,
      vatPayer: true,
    }
    await seedDefaultNumberSeries(db)
    await onJih(async (tx) => {
      await tx.centreCompany.upsert({
        where: { centreId: JIH },
        create: { centreId: JIH, ...fields },
        update: fields,
      })
    })
  }

  /** The sale and its money: a sale with no money behind it is a debt that blocks holds. */
  const paidSale = async (product: Product, profileId: string) => {
    const sold = await sales.sell(product, profileId)
    await onJih((tx) =>
      app.get(PaymentPostingService).recordPaid(tx, {
        tender: 'cash',
        profileId,
        parts: [
          { orderId: sold.orderId, orderDuePartId: sold.duePartId, bookingId: null, amountMinor: sold.amountMinor },
        ],
        amountMinor: sold.amountMinor,
        roundingMinor: 0,
        tenderedMinor: null,
        actor: { kind: 'system', staffId: null },
        updatedBy: null,
        clientRequestId: null,
        testMode: false,
        paidAt: new Date(),
      }),
    )
    return sold
  }

  /** A sold pass of `product`, paid for; `data` overrides the row (validity, void). */
  const passOf = async (product: Product, profileId: string, data: object = {}): Promise<string> => {
    const sold = await paidSale(product, profileId)
    return onJih(async (tx) => {
      const pass = await tx.pass.findFirstOrThrow({ where: { orderLineId: sold.lineId }, select: { id: true } })
      await tx.pass.update({ where: { id: pass.id }, data })
      return pass.id
    })
  }

  /** A sold voucher that can be redeemed: the code is what `prepare` would have issued, its hash set here. */
  const voucherOf = async (product: Product, profileId: string, code: string): Promise<string> => {
    const sold = await paidSale(product, profileId)
    return onJih(async (tx) => {
      const voucher = await tx.giftVoucher.findFirstOrThrow({
        where: { orderLineId: sold.lineId },
        select: { id: true },
      })
      await tx.giftVoucher.update({
        where: { id: voucher.id },
        data: { codeHash: voucherCodeHash(code), codeLast4: code.slice(-4) },
      })
      return voucher.id
    })
  }

  /** A live gateway payment holding value or uses (passes design §4.1): nothing posted, its columns reserve. */
  const plantReservation = (
    profileId: string,
    held: { voucherId?: string; voucherMinor?: number; allowanceId?: string; uses?: number },
    extra: { status?: 'created' | 'pending' | 'failed'; createdAt?: Date } = {},
  ) =>
    onJih(async (tx) => {
      const account = await tx.paymentGatewayAccount.create({
        data: {
          centreId: JIH,
          provider: 'comgate',
          merchantId: `merchant-${randomUUID()}`,
          secretCiphertext: Buffer.from('not-a-secret'),
          keyRef: 'tender-key',
          archivedAt: new Date(),
        },
        select: { id: true },
      })
      return tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: profileId,
          gatewayAccountId: account.id,
          tender: 'gateway',
          provider: 'comgate',
          status: extra.status ?? 'pending',
          amountMinor: 10_000,
          currency: 'CZK',
          reservedVoucherId: held.voucherId ?? null,
          reservedVoucherMinor: held.voucherMinor ?? 0,
          reservedAllowanceId: held.allowanceId ?? null,
          reservedUses: held.uses ?? 0,
          ...(extra.createdAt === undefined ? {} : { createdAt: extra.createdAt }),
        },
        select: { id: true },
      })
    })

  /** `startsAt`: when the courts of this checkout are played. */
  const as = (identity: TestUsername, startsAt: string = AT_10) => {
    const auth = getAuthHeader(identity)
    const price = (courts: readonly { n: number; minutes?: number }[], choice: TenderChoice = {}) =>
      request(server())
        .post(jih(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(auth)
        .send({
          activityId: SQUASH,
          startsAt,
          minutes: 60,
          courts: courts.map(({ n, minutes }) => ({
            resourceId: court(n),
            addOns: [],
            ...(minutes === undefined ? {} : { minutes }),
          })),
          ...choice,
        })
    const hold = async (courts: readonly { n: number; minutes?: number }[]) => {
      const res = await request(server())
        .post(jih(`/${BOOKINGS_PATH}`))
        .set(auth)
        .send({
          activityId: SQUASH,
          items: courts.map(({ n, minutes }) => ({ resourceId: court(n), startsAt, minutes: minutes ?? 60 })),
        })
      expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
      const body = res.body as { orderId: string; bookings: { id: string }[] }
      return { orderId: body.orderId, bookingIds: body.bookings.map(({ id }) => id) }
    }
    const confirm = (orderId: string, body: object) =>
      request(server())
        .post(jih(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${CONFIRM_PATH}`))
        .set(auth)
        .send({ addOns: [], acceptTermsVersion: null, ...body })
    /** Price, hold and confirm as shown; the raw answer of the confirmation. */
    const checkout = async (
      courts: readonly { n: number; minutes?: number }[],
      choice: TenderChoice,
      remainder: string,
    ) => {
      const priced = (await price(courts, choice)).body as PriceBody
      const held = await hold(courts)
      const { passId, benefitCards, ...codes } = choice
      const res = await confirm(held.orderId, {
        ...codes,
        remainder,
        expectedFingerprint: priced.fingerprint,
        expectedRemainderMinor: priced.remainderMinor,
        ...(passId === undefined ? {} : { pass: { passId, expectedUses: priced.pass?.usesNeeded ?? 0 } }),
        ...(benefitCards === undefined
          ? {}
          : { benefitCards: { ...benefitCards, expectedRemainderMinor: priced.benefit?.remainderMinor ?? 0 } }),
      })
      return { ...held, priced, res }
    }
    return { price, hold, confirm, checkout }
  }

  return { ...sales, onJih, completeCompany, passOf, voucherOf, plantReservation, as }
}
