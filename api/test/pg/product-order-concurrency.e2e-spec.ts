import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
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
  RECEPTION_PRODUCT_SALES_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance } from '../../src/sales/ledger/balances'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { jih } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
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
      .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })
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
        .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })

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

  describe('credit (plan V14)', () => {
    const setCredit = (amountMinor: number) =>
      f.onJih(async (tx) => {
        const current = await creditBalance(tx, CUSTOMER)
        if (current !== amountMinor) await plantCredit(tx, CUSTOMER, amountMinor - current, new Date())
      })
    const balance = () => f.onJih((tx) => creditBalance(tx, CUSTOMER))
    const buy = (productId: string, expectedMinor: number, clientRequestId: string = randomUUID()) =>
      request(app.getHttpServer())
        .post(ORDERS)
        .set(getAuthHeader('test-customer'))
        .send({ clientRequestId, productId, channel: 'all', acceptTermsVersion: null, credit: { expectedMinor } })
    const sell = (productId: string, tenders: object[]) =>
      request(app.getHttpServer())
        .post(jih(`/${RECEPTION_PRODUCT_SALES_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ clientRequestId: randomUUID(), customerId: CUSTOMER, productId, tenders })
    const summaryOf = (answers: request.Response[]) =>
      answers.map((res) => `${String(res.status)} ${(res.body as { code?: string }).code ?? ''}`.trim()).sort()

    it('four whole purchases on a balance for one: one 201, the rest a clean 409 CREDIT_CHANGED, no trigger 500', async () => {
      const product = await f.mix8()
      await setCredit(180_000)

      const answers = await Promise.all([1, 2, 3, 4].map(() => buy(product.id, 180_000)))

      expect(summaryOf(answers)).toEqual(['201', '409 CREDIT_CHANGED', '409 CREDIT_CHANGED', '409 CREDIT_CHANGED'])
      expect(await balance()).toBe(0)
    })

    it('four desk sales on a balance for one: one 201, the rest a clean 409 CREDIT_INSUFFICIENT', async () => {
      const product = await f.mix8()
      await setCredit(180_000)

      const answers = await Promise.all(
        [1, 2, 3, 4].map(() => sell(product.id, [{ tender: 'credit', amountMinor: 180_000 }])),
      )

      expect(summaryOf(answers)).toEqual([
        '201',
        '409 CREDIT_INSUFFICIENT',
        '409 CREDIT_INSUFFICIENT',
        '409 CREDIT_INSUFFICIENT',
      ])
      expect(await balance()).toBe(0)
    })

    it('a reservation, a whole purchase and a desk sale race on one balance: one takes it, and none deadlocks', async () => {
      for (let round = 0; round < 3; round += 1) {
        const dearer = await f.mix8()
        const product = await f.mix8({ priceMinor: 50_000 })
        await setCredit(50_000)

        const answers = await Promise.all([
          buy(dearer.id, 50_000),
          buy(product.id, 50_000),
          sell(product.id, [{ tender: 'credit', amountMinor: 50_000 }]),
          buy(dearer.id, 50_000),
        ])

        const summary = summaryOf(answers)
        expect(summary.filter((line) => line === '201')).toHaveLength(1)
        expect(summary.filter((line) => line.startsWith('5'))).toEqual([])
        await f.onJih((tx) =>
          tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
        )
      }
    })

    it('a start holding the payer and waiting for the account lets a spend finish: its foreign key does not wait', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      let start: Promise<request.Response> | undefined
      // What a spend does in order: the account, then an insert whose foreign key takes this share of the profile.
      await f.onJih(async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM ledger_account
          WHERE centre_id = ${JIH}::uuid AND kind = 'customer_credit' AND customer_profile_id = ${CUSTOMER}::uuid
          FOR UPDATE`
        start = buy(product.id, 50_000).then((res) => res)
        await new Promise((resolve) => setTimeout(resolve, 1_500))
        await tx.$queryRaw`SELECT id FROM customer_profile WHERE id = ${CUSTOMER}::uuid FOR KEY SHARE`
      })
      const res = await start
      expect(res?.status).toBe(201)
    })

    it('a double tap, whole by credit, with credit for four: one payment, one pass, one spend', async () => {
      const product = await f.mix8()
      await setCredit(4 * 180_000)
      const id = randomUUID()

      const answers = await Promise.all([1, 2, 3, 4].map(() => buy(product.id, 180_000, id)))

      expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201])
      const paymentIds = new Set(answers.map((res) => (res.body as { paymentId: string }).paymentId))
      expect(paymentIds.size).toBe(1)
      expect(answers.map((res) => (res.body as { fulfilled: boolean }).fulfilled)).toEqual([true, true, true, true])
      expect(await balance()).toBe(3 * 180_000)
      expect(await f.onJih((tx) => tx.payment.count({ where: { clientRequestId: id } }))).toBe(1)
    })

    it('a double tap, partly by credit: one payment, one reservation, and every answer has the gateway page', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const id = randomUUID()

      const answers = await Promise.all([1, 2, 3, 4].map(() => buy(product.id, 50_000, id)))

      expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201])
      const [first] = answers
      const { paymentId, redirectUrl } = first?.body as { paymentId: string; redirectUrl: string }
      expect(redirectUrl).toContain('fake-comgate-page')
      for (const res of answers) expect(res.body).toEqual({ paymentId, redirectUrl, fulfilled: false })
      expect(
        await f.onJih((tx) =>
          tx.payment.count({ where: { clientRequestId: id, tender: 'gateway', creditReservedMinor: 50_000 } }),
        ),
      ).toBe(1)
      const creates = comgateFake.requests.filter((row) => row.method === 'POST' && row.path.endsWith('/payment.json'))
      expect(creates).toHaveLength(1)
    })

    it('a double tap on the gateway alone: one payment and one order', async () => {
      const product = await f.mix8()
      const id = randomUUID()
      const orders = () => f.onJih((tx) => tx.order.count({ where: { customerProfileId: CUSTOMER } }))
      const before = await orders()
      const tap = () =>
        request(app.getHttpServer())
          .post(ORDERS)
          .set(getAuthHeader('test-customer'))
          .send({ clientRequestId: id, productId: product.id, channel: 'all', acceptTermsVersion: null })

      const answers = await Promise.all([tap(), tap(), tap(), tap()])

      expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201])
      expect(new Set(answers.map((res) => (res.body as { paymentId: string }).paymentId)).size).toBe(1)
      expect(await orders()).toBe(before + 1)
    })

    it('a push, a refresh and two syncs on a partly credit purchase: one spend, one pass, order 0', async () => {
      const product = await f.mix8()
      await setCredit(50_000)
      const { body } = await buy(product.id, 50_000).expect(201)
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
      const credit = await f.onJih((tx) =>
        tx.payment.findMany({
          where: { tender: 'credit', status: 'paid', parts: { some: { orderId } } },
          select: { amountMinor: true },
        }),
      )
      expect(credit.map((row) => row.amountMinor)).toEqual([50_000])
      expect(await balance()).toBe(0)
    })

    it('a spend elsewhere racing PAID: one of the two gets the credit, the other refuses or sends the money back', async () => {
      const product = await f.mix8()
      const small = await f.mix8({ priceMinor: 50_000 })
      await setCredit(50_000)
      const { body } = await buy(product.id, 50_000).expect(201)
      const { paymentId } = body as { paymentId: string }
      const { transId } = await started(paymentId)
      comgateFake.pay(transId)
      await f.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { status: 'cancelled' } }))

      const [whole] = await Promise.all([
        buy(small.id, 50_000),
        app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile'),
      ])

      const { status } = await f.onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      const refunds = await f.onJih((tx) => tx.refund.count({ where: { paymentId, reason: 'payment_too_late' } }))
      expect(status).toBe('paid')
      expect(await balance()).toBe(0)
      // The whole purchase won and the gateway's money goes back, or PAID won and the whole purchase saw a changed figure.
      expect([whole.status, refunds]).toEqual(whole.status === 201 ? [201, 1] : [409, 0])
    })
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
