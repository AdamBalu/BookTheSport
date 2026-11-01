import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Prisma } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CANCEL_PATH, MY_BOOKINGS_PATH } from '../../src/booking/config'
import {
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
  RECEPTION_PAYMENTS_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { readPgSmokeRun } from '../pg-db'
import { createCode, jih, NOW } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const MS_TO_BE_SURE_IT_WAITS = 400

interface TenderChoice {
  passId?: string
  voucherCode?: string
  discountCode?: string
}

/**
 * Review of Passes (M2, L1, L2, L3, H2) on the real PostgreSQL. One lock order everywhere: credit, the pass, the voucher.
 * Reservations are read and written under those locks, and one customer's use of a limited code takes its turn. PGlite has
 * one connection, so none of this can race there.
 */
describe('Locks of passes, vouchers and codes on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  const server = () => app.getHttpServer() as Parameters<typeof request>[0]
  const auth = () => getAuthHeader('test-customer')

  const held = async (ns: readonly number[], choice: TenderChoice) => {
    const as = f.as('test-customer')
    const courts = ns.map((n) => ({ n }))
    const priced = (await as.price(courts, choice).expect(200)).body as PriceBody
    return { ...(await as.hold(courts)), priced }
  }
  const pay = ({ orderId, priced }: Awaited<ReturnType<typeof held>>, choice: TenderChoice) => {
    const { passId, ...codes } = choice
    return request(server())
      .post(jih(`/${PAY_ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`))
      .set(auth())
      .send({
        addOns: [],
        acceptTermsVersion: null,
        channel: 'all',
        expectedFingerprint: priced.fingerprint,
        ...codes,
        ...(passId === undefined ? {} : { pass: { passId, expectedUses: priced.pass?.usesNeeded ?? 0 } }),
        expectedRemainderMinor: priced.remainderMinor,
      })
  }
  /** Two tabs of one customer: both courts priced and held, then both pay at once. */
  const raceToPay = async (choice: TenderChoice, courts: readonly (readonly number[])[] = [[2], [3]]) => {
    const orders = []
    for (const ns of courts) orders.push(await held(ns, choice))
    const answers = await Promise.all(orders.map((order) => pay(order, choice)))
    return answers.map((res) => [res.status, (res.body as { code?: string }).code ?? null] as const).sort()
  }
  /** Runs `body` while this test's own transaction holds `lock`, and lets it go only once `body` has been waiting. */
  const whileHolding = async <T>(lock: (tx: OwnerTx) => Promise<unknown>, body: () => Promise<T>): Promise<T> => {
    let release = (): void => undefined
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const holding = new Promise<void>((resolve, reject) => {
      inCentre(db, JIH, async (tx) => {
        await lock(tx)
        resolve()
        await released
      }).catch(reject)
    })
    await holding
    const result = await body()
    release()
    return result
  }
  const pause = () =>
    new Promise((resolve) => {
      setTimeout(resolve, MS_TO_BE_SURE_IT_WAITS)
    })
  const holdCredit = (tx: OwnerTx) =>
    tx.$queryRaw`SELECT id FROM ledger_account WHERE kind = 'customer_credit' AND customer_profile_id = ${CUSTOMER}::uuid FOR UPDATE`
  /** Whether a row can be locked right now: anything that took it already would refuse this. */
  const stillFree = (table: 'product_pass' | 'product_gift_voucher', id: string) =>
    inCentre(db, JIH, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${id}::uuid FOR NO KEY UPDATE SKIP LOCKED`,
      )
      return rows.length === 1
    })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    await seedDefaultNumberSeries(db)
    await request(server())
      .put(jih(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  beforeEach(async () => {
    comgateFake.reset()
    freezeDate(NOW)
    await inCentre(db, JIH, freeTheCourts)
    await f.onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('reserving at `pay` (L1, M2)', () => {
    it('M2: a code limited per customer, two orders at once: one starts, the other is CODE_USED_UP', async () => {
      const { code, id } = await createCode(app, { kind: 'percent', value: 2000, maxUsesPerCustomer: 1 })
      expect(await raceToPay({ discountCode: code })).toEqual([
        [201, null],
        [409, 'CODE_USED_UP'],
      ])
      const live = await f.onJih((tx) =>
        tx.payment.count({
          where: { status: { in: ['created', 'pending'] }, checkoutSnapshot: { path: ['discountCodeId'], equals: id } },
        }),
      )
      expect(live).toBe(1)
    })

    it('L1: the last use of a pass, two orders at once: one reserves it, the other is refused', async () => {
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const allowance = await f.onJih((tx) =>
        tx.passAllowance.findFirstOrThrow({
          where: { passId, usesGranted: 5 },
          select: { id: true },
        }),
      )
      await f.plantReservation(CUSTOMER, { allowanceId: allowance.id, uses: 4 })
      // Two courts each, so the gateway has something left to take.
      const answers = await raceToPay({ passId }, [
        [2, 3],
        [4, 5],
      ])
      expect(answers.map(([status]) => status)).toEqual([201, 409])
      expect(['TENDERS_CHANGED', 'PASS_NOT_APPLICABLE']).toContain(answers[1]?.[1])
    })

    it('L1: all of a voucher, two orders at once: only one reserves it', async () => {
      const code = 'AAAA-BBBB-LOCK-0001'
      const { priced } = await held([1], {})
      await inCentre(db, JIH, freeTheCourts)
      // Less than a court, so the gateway has something left to take.
      const valueMinor = priced.remainderMinor - 5_000
      const voucherId = await f.voucherOf(
        await f.voucher({ priceMinor: valueMinor, voucherValueMinor: valueMinor }),
        CUSTOMER,
        code,
      )
      const answers = await raceToPay({ voucherCode: code })
      expect(answers).toEqual([
        [201, null],
        [409, 'TENDERS_CHANGED'],
      ])
      const reserved = await f.onJih((tx) =>
        tx.payment.count({ where: { reservedVoucherId: voucherId, status: { in: ['created', 'pending'] } } }),
      )
      expect(reserved).toBe(1)
    })
  })

  describe('one lock order (L2): credit, then the pass, then the voucher', () => {
    const planted = () => f.onJih((tx) => plantCredit(tx, CUSTOMER, 1_000, new Date(NOW)))

    it('a free cancel waits for credit before it touches the pass', async () => {
      await planted()
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const { orderId } = await f.as('test-customer').checkout([{ n: 1 }], { passId }, 'none')
      const booking = await f.onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId }, select: { id: true } }))
      const cancelled = await whileHolding(holdCredit, async () => {
        let answered = false
        const answer = request(server())
          .post(jih(`/${MY_BOOKINGS_PATH}/${booking.id}/${CANCEL_PATH}`))
          .set(auth())
          .send({ expectedFeeMinor: 0 })
          .then((res) => {
            answered = true
            return res
          })
        await pause()
        expect({ answered, passFree: await stillFree('product_pass', passId) }).toEqual({
          answered: false,
          passFree: true,
        })
        return { answer }
      })
      expect((await cancelled.answer).status).toBe(200)
    })

    it('a void waits for credit before it touches the pass', async () => {
      await planted()
      const passId = await f.passOf(await f.mix8(), CUSTOMER)
      const voided = await whileHolding(holdCredit, async () => {
        let answered = false
        const answer = request(server())
          .post(jih(`/reception/passes/${passId}/void`))
          .set(getAuthHeader('test-reception-refund'))
          .send({ target: 'original_method', reason: 'customer_request', clientRequestId: randomUUID() })
          .then((res) => {
            answered = true
            return res
          })
        await pause()
        expect({ answered, passFree: await stillFree('product_pass', passId) }).toEqual({
          answered: false,
          passFree: true,
        })
        return { answer }
      })
      expect((await voided.answer).status).toBe(200)
    })

    it('a desk payment waits for credit before the voucher, whichever tender came first', async () => {
      await planted()
      const code = 'AAAA-BBBB-LOCK-0002'
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const { orderId } = await f.as('test-customer').checkout([{ n: 4 }], {}, 'pay_later')
      const part = await f.onJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true, amountMinor: true } }),
      )
      const done = await whileHolding(holdCredit, async () => {
        const answer = request(server())
          .post(jih(`/${RECEPTION_PAYMENTS_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({
            clientRequestId: randomUUID(),
            items: [{ duePartId: part.id, bookingId: null, amountMinor: part.amountMinor }],
            tenders: [
              { tender: 'voucher', code, amountMinor: part.amountMinor - 1_000 },
              { tender: 'credit', amountMinor: 1_000 },
            ],
          })
          .then((res) => res)
        await pause()
        expect(await stillFree('product_gift_voucher', voucherId)).toBe(true)
        return { answer }
      })
      expect((await done.answer).status).toBe(201)
    })
  })

  describe('a refund to a voucher (L3)', () => {
    it('waits for a void in flight, then reads it: the money goes to credit, not onto a dead voucher', async () => {
      const code = 'AAAA-BBBB-LOCK-0003'
      const voucherId = await f.voucherOf(await f.voucher(), CUSTOMER, code)
      const { orderId } = await f.as('test-customer').checkout([{ n: 5 }], { voucherCode: code }, 'none')
      const booking = await f.onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId }, select: { id: true } }))
      const balance = async () =>
        f.onJih(async (tx) => {
          const { _sum } = await tx.ledgerEntry.aggregate({
            where: { centreId: JIH, account: { giftVoucherId: voucherId } },
            _sum: { amountMinor: true },
          })
          return Number(_sum.amountMinor ?? 0)
        })
      const before = await balance()
      const cancelled = await whileHolding(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM product_gift_voucher WHERE id = ${voucherId}::uuid FOR NO KEY UPDATE`
          await tx.giftVoucher.update({ where: { id: voucherId }, data: { voidedAt: new Date(NOW) } })
        },
        async () => {
          const answer = request(server())
            .post(jih(`/${MY_BOOKINGS_PATH}/${booking.id}/${CANCEL_PATH}`))
            .set(auth())
            .send({ expectedFeeMinor: 0 })
            .then((res) => res)
          await pause()
          return { answer }
        },
      )
      expect((await cancelled.answer).status).toBe(200)
      expect(await balance()).toBe(before)
      const refunds = await f.onJih((tx) =>
        tx.refund.findMany({ where: { bookingId: booking.id }, select: { target: true, tender: true } }),
      )
      expect(refunds).toEqual([{ target: 'credit', tender: null }])
    })
  })

  describe('a PAID that fails to deliver (H2)', () => {
    it('a CHECK nothing foresaw rolls back to its savepoint on real PostgreSQL, and the money goes back', async () => {
      const product = await f.mix8({ validityMonths: null, validUntilDate: new Date('2026-11-10T00:00:00.000Z') })
      const start = await request(server())
        .post(jih('/me/product-orders'))
        .set(getAuthHeader('test-customer-trusted'))
        .send({ clientRequestId: randomUUID(), productId: product.id, channel: 'all', acceptTermsVersion: null })
      expect(start.status).toBe(201)
      const { paymentId } = start.body as { paymentId: string }
      const { providerTransactionId } = await f.onJih((tx) =>
        tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { providerTransactionId: true } }),
      )
      comgateFake.pay(providerTransactionId ?? '')
      freezeDate('2026-11-11T09:00:00.000Z')
      jest.spyOn(app.get(ProductSalesService), 'undeliverable').mockResolvedValue(null)

      await app.get(PaymentConfirmer).sync(JIH, paymentId, 'reconcile')

      const refunds = await f.onJih((tx) =>
        tx.refund.findMany({ where: { paymentId }, select: { reason: true, amountMinor: true } }),
      )
      expect(refunds).toEqual([{ reason: 'payment_too_late', amountMinor: product.priceMinor }])
      expect(await f.onJih((tx) => tx.pass.count({ where: { productId: product.id } }))).toBe(0)
    })
  })
})
