import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import {
  COMGATE_NOTIFY_PATH,
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { jih } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ORDERS = jih(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`)

/**
 * A product and tenders on the real PostgreSQL (passes design §14, plan V9, Review Focus 8): a push, a refresh and a sync
 * race to fulfil, and the loser must read `already`, never an error that rolls the money back.
 */
describe('Online product concurrency on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>

  /** A status poll, a push and two syncs at once, past the 5 s between two asks of the return page. */
  const race = async (paymentId: string, transId: string) => {
    const fake = comgateFake.pay(transId)
    if (!fake) throw new Error('The fake knows no such payment.')
    await f.onJih(
      (tx) => tx.$executeRaw`UPDATE payment SET updated_at = now() - interval '1 minute' WHERE id = ${paymentId}::uuid`,
    )
    const confirmer = app.get(PaymentConfirmer, { strict: false })
    const answers = await Promise.all([
      request(app.getHttpServer())
        .post(jih(`/${COMGATE_NOTIFY_PATH}`))
        .send(comgateFake.notificationOf(fake)),
      request(app.getHttpServer())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(getAuthHeader('test-customer')),
      confirmer.sync(JIH, paymentId, 'reconcile'),
      confirmer.sync(JIH, paymentId, 'reconcile'),
    ])
    expect([answers[0].status, answers[1].status]).toEqual([200, 200])
  }
  const started = async (paymentId: string) => {
    const payment = await f.onJih((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }),
    )
    return { transId: payment.providerTransactionId ?? '', orderId: payment.parts[0]?.orderId ?? '' }
  }
  const countsOf = (orderId: string, paymentId: string) =>
    f.onJih(async (tx) => ({
      passes: await tx.pass.count({ where: { orderLine: { orderId } } }),
      charges: await tx.ledgerTransaction.count({
        where: { kind: 'order_charge', entries: { some: { account: { kind: 'order', orderId } } } },
      }),
      payments: await tx.ledgerTransaction.count({
        where: { kind: 'payment', entries: { some: { account: { kind: 'order', orderId } } } },
      }),
      documents: await tx.billingDocument.count({ where: { paymentId } }),
      refunds: await tx.refund.count({ where: { paymentId } }),
      status: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
    }))

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    await f.onJih(freeTheCourts)
    await request(app.getHttpServer())
      .put(jih(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  beforeEach(() => {
    comgateFake.reset()
  })

  afterEach(async () => {
    jest.useRealTimers()
    await f.onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  it('a push, a refresh and two syncs: one pass, one charge, one payment, one receipt, no refund', async () => {
    const product = await f.mix8()
    const { body } = await request(app.getHttpServer())
      .post(ORDERS)
      .set(getAuthHeader('test-customer'))
      .send({ productId: product.id, channel: 'all', acceptTermsVersion: null })
      .expect(201)
    const { paymentId } = body as { paymentId: string }
    const { transId, orderId } = await started(paymentId)

    await race(paymentId, transId)

    expect(await countsOf(orderId, paymentId)).toEqual({
      passes: 1,
      charges: 1,
      payments: 1,
      documents: 1,
      refunds: 0,
      status: 'paid',
    })
  })

  it('four parallel starts: one 201, the rest a clean 409 PAYMENT_IN_PROGRESS, no deadlock and one more order', async () => {
    const product = await f.mix8()
    const orders = () => f.onJih((tx) => tx.order.count({ where: { customerProfileId: CUSTOMER } }))
    const before = await orders()
    const start = () =>
      request(app.getHttpServer())
        .post(ORDERS)
        .set(getAuthHeader('test-customer'))
        .send({ productId: product.id, channel: 'all', acceptTermsVersion: null })

    const answers = await Promise.all([start(), start(), start(), start()])

    const summary = answers.map((res) => `${String(res.status)} ${(res.body as { code?: string }).code ?? ''}`.trim())
    expect(summary.sort()).toEqual([
      '201',
      '409 PAYMENT_IN_PROGRESS',
      '409 PAYMENT_IN_PROGRESS',
      '409 PAYMENT_IN_PROGRESS',
    ])
    expect(await orders()).toBe(before + 1)
  })

  it('tenders on a held order in the same race: one draw, one voucher payment', async () => {
    const code = 'GGGG-HHHH-JJJJ-0001'
    const voucherId = await f.voucherOf(
      await f.voucher({ priceMinor: 15_000, voucherValueMinor: 15_000 }),
      CUSTOMER,
      code,
    )
    const passId = await f.passOf(await f.mix8(), CUSTOMER)
    const { id: allowanceId } = await f.onJih((tx) =>
      tx.passAllowance.findFirstOrThrow({ where: { passId, usesGranted: 5 }, select: { id: true } }),
    )
    await f.onJih((tx) =>
      tx.passUse.create({
        data: {
          centreId: JIH,
          allowanceId,
          actorKind: 'system',
          kind: 'adjustment',
          delta: -4,
          reason: 'recording_error',
        },
      }),
    )
    const customer = f.as('test-customer')
    const courts = [{ n: 1 }, { n: 2 }]
    const choice = { passId, voucherCode: code }
    freezeDate(new Date('2026-11-10T09:00:00.000Z').toISOString())
    const priced = (await customer.price(courts, choice)).body as PriceBody
    const held = await customer.hold(courts)
    const { body } = await request(app.getHttpServer())
      .post(jih(`/${PAY_ORDERS_PATH}/${held.orderId}/${ORDER_PAY_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        addOns: [],
        acceptTermsVersion: null,
        channel: 'all',
        expectedFingerprint: priced.fingerprint,
        voucherCode: code,
        pass: { passId, expectedUses: 1 },
        expectedRemainderMinor: priced.remainderMinor,
      })
      .expect(201)
    jest.useRealTimers()
    const { paymentId } = body as { paymentId: string }
    const { providerTransactionId } = await f.onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))

    await race(paymentId, providerTransactionId ?? '')

    expect(
      await f.onJih(async (tx) => ({
        settlements: await tx.ledgerTransaction.count({
          where: { kind: 'pass_settlement', entries: { some: { account: { kind: 'order', orderId: held.orderId } } } },
        }),
        redeems: await tx.ledgerTransaction.count({
          where: { kind: 'voucher_redeem', entries: { some: { account: { kind: 'order', orderId: held.orderId } } } },
        }),
        uses: await tx.passUse.count({ where: { bookingId: { in: held.bookingIds } } }),
        voucherPayments: await tx.payment.count({ where: { giftVoucherId: voucherId, tender: 'voucher' } }),
        refunds: await tx.refund.count({ where: { paymentId } }),
        status: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
      })),
    ).toEqual({ settlements: 1, redeems: 1, uses: 1, voucherPayments: 1, refunds: 0, status: 'paid' })
  })
})
