import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ComgateGateway } from '../../src/apis/comgate/comgate.gateway'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { AppConfigService } from '../../src/config/app-config.service'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  COMGATE_NOTIFY_PATH,
  ME_PATH,
  MY_DEBT_PAYMENTS_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  ORDER_PAY_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  WALLET_ENTRIES_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { RefundSender } from '../../src/payments/refunds/refund-sender'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditAvailable, creditBalance } from '../../src/sales/ledger/balances'
import { RefundsService } from '../../src/sales/refunds/refunds.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS, FakePayment } from '../mocks/fake-comgate/state'
import { tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { neverWentLive } from '../utils/gateway.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, bookViaApi, freeTheCourts, JIH, squashAt } from '../utils/my-bookings.utils'

const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
/** After every booking of D, so what was booked for D is played, or past due. */
const AFTER_D = '2026-11-13T09:00:00.000Z'
const JANA = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)

interface MyPayment {
  status: string
  outcome: string
  documents: { number: string }[]
}

/**
 * Credit design §2.9 "Test credit does not survive going live", and what the design leaves open beside it: test money that
 * has already landed. It was a rehearsal: at the switch it stops being money, and every step of that stays zero-sum.
 */
describe('Test money at the switch to live', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const url = (path: string) => centreUrl('jih', path)
  const post = (path: string, identity: TestUsername) => request(server()).post(url(path)).set(getAuthHeader(identity))
  const push = (body: object) =>
    request(server())
      .post(url(`/${COMGATE_NOTIFY_PATH}`))
      .send(body)

  const allowLive = () => {
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
  }
  const switchMode = (testMode: boolean) =>
    request(server()).patch(`${GATEWAY_URL}/mode`).set(getAuthHeader('test-centre-admin')).send({ testMode })
  const goLive = async () => {
    allowLive()
    await switchMode(false).expect(200)
  }

  const nextTime = () => {
    slot += 1
    return `${String(7 + (slot % 14)).padStart(2, '0')}:00`
  }
  const startedId = (res: request.Response): string => {
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    return (res.body as { paymentId: string }).paymentId
  }
  const noteOf = (payment: FakePayment | null) => {
    if (!payment) throw new Error('The fake knows no such payment.')
    return comgateFake.notificationOf(payment)
  }
  /** Pays a started payment on the fake, and the notification lands. */
  const landed = async (paymentId: string) => {
    const { providerTransactionId } = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    await push(noteOf(comgateFake.pay(providerTransactionId ?? ''))).expect(200)
  }

  /** A real future court paid on the test gateway, whole. */
  const testPaidCourt = async (extra: object = {}) => {
    const held = await post(`/${BOOKINGS_PATH}`, 'test-customer')
      .send(squashAt(1 + (slot % 5), D, nextTime()))
      .expect(201)
    const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string; totalMinor: number } }
    const paymentId = startedId(
      await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`, 'test-customer').send({
        channel: 'all',
        addOns: [],
        expectedFingerprint: price.fingerprint,
        acceptTermsVersion: null,
        ...extra,
      }),
    )
    await landed(paymentId)
    const { id: bookingId } = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))
    return { orderId, bookingId, paymentId, priceMinor: price.totalMinor }
  }
  /** The customer cancels it, and the centre's policy sends the money to credit. */
  const cancelToCredit = async (bookingId: string) => {
    await onJih((tx) =>
      tx.cancellationPolicy.updateMany({
        where: { centreId: JIH, archivedAt: null },
        data: { refundTarget: 'credit' },
      }),
    )
    return post(`/${ME_PATH}/bookings/${bookingId}/cancel`, 'test-customer').send({ expectedFeeMinor: 0 })
  }
  const askRefund = (paymentId: string, amountMinor: number, target: 'credit' | 'original_method') =>
    post(`/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`, 'test-reception-refund').send({
      clientRequestId: randomUUID(),
      amountMinor,
      target,
      reason: 'closure',
    })
  const payout = (profileId: string, expectedMinor: number) =>
    post(`/reception/customers/${profileId}/credit/payouts`, 'test-reception-refund').send({
      clientRequestId: randomUUID(),
      expectedMinor,
      tender: 'cash',
    })
  const topUp = async (amountMinor = 75000) => {
    const paymentId = startedId(
      await post(`/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`, 'test-customer').send({ amountMinor, channel: 'all' }),
    )
    await landed(paymentId)
    return paymentId
  }

  const bookingOf = (id: string) => onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id } }))
  const balanceOf = (profileId = JANA) => onJih((tx) => creditBalance(tx, profileId))
  const availableOf = (profileId = JANA) => onJih((tx) => creditAvailable(tx, profileId, new Date(NOW)))
  const setCredit = (profileId: string, amountMinor: number) =>
    onJih(async (tx) => {
      await plantCredit(tx, profileId, amountMinor - (await creditBalance(tx, profileId)), new Date(NOW))
    })
  const outstandingOf = (bookingId: string) =>
    onJih(async (tx) => (await app.get<Settlement>(SETTLEMENT).outstandingByBooking(tx, [bookingId])).get(bookingId))
  const refundsOf = (paymentId: string) =>
    onJih((tx) => tx.refund.findMany({ where: { paymentId }, orderBy: { id: 'asc' } }))
  const mine = async (paymentId: string, identity: TestUsername = 'test-customer') =>
    (
      await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}/${paymentId}`))
        .set(getAuthHeader(identity))
        .expect(200)
    ).body as MyPayment
  /** Zero-sum, and the test money gone from where the gateway would have paid it out. */
  const ledgerSum = async () =>
    Number(
      (await onJih((tx) => tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })))._sum
        .amountMinor ?? 0,
    )
  const clearingNow = async () =>
    Number(
      (
        await onJih((tx) =>
          tx.ledgerEntry.aggregate({
            where: { centreId: JIH, account: { kind: 'gateway_clearing' } },
            _sum: { amountMinor: true },
          }),
        )
      )._sum.amountMinor ?? 0,
    )
  /** What this case moved on the account, whatever an earlier case left. */
  let clearingAtStart = 0
  const clearingOf = async () => (await clearingNow()) - clearingAtStart
  const transactionCount = () => onJih((tx) => tx.ledgerTransaction.count({ where: { centreId: JIH } }))
  const liveNumbers = () =>
    onJih((tx) => tx.billingDocument.count({ where: { centreId: JIH, numberSeriesId: { not: null } } }))
  const switchAudits = () =>
    onJih(async (tx) =>
      (
        await tx.auditLogEntry.findMany({
          where: { centreId: JIH, entityType: 'PaymentGatewayAccount' },
          orderBy: { id: 'asc' },
        })
      ).map(({ newValues }) => newValues as Record<string, unknown>),
    )

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp({ imports: [PaymentsCronModule] }))
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(GATEWAY_URL)
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    await onJih(freeTheCourts)
    await onJih((tx) =>
      tx.centreSettings.update({
        where: { centreId: JIH },
        data: { creditTopUpPresetsMinor: [75000, 50000], creditPayoutAllowed: true },
      }),
    )
  })

  beforeEach(async () => {
    comgateFake.reset()
    freezeDate(NOW)
    await setCredit(JANA, 0)
    await setCredit(TRUSTED, 0)
    clearingAtStart = await clearingNow()
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.payment.updateMany({
        where: { testMode: true, testCreditVoidedAt: null },
        data: { testCreditVoidedAt: new Date(NOW) },
      })
      await tx.refund.updateMany({
        where: { testCreditVoidedAt: null },
        data: { testCreditVoidedAt: new Date(NOW) },
      })
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      await clearCentreLedger(tx, JIH)
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('credit from a refund of test money', () => {
    it('the whole sequence: a test-paid court, cancelled to credit, then live: the credit is gone', async () => {
      const { bookingId, paymentId, priceMinor } = await testPaidCourt()
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')

      // A rehearsal may do this: the refund to credit stands while the centre is on test.
      expect((await cancelToCredit(bookingId)).status).toBeLessThan(300)
      expect(await balanceOf()).toBe(priceMinor)
      const [refund] = await refundsOf(paymentId)
      expect(refund).toMatchObject({ target: 'credit', status: 'accepted', testCreditVoidedAt: null })

      await goLive()

      expect(await balanceOf()).toBe(0)
      expect(await availableOf()).toBe(0)
      expect((await refundsOf(paymentId))[0]?.testCreditVoidedAt).not.toBeNull()
      expect(await ledgerSum()).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect((await bookingOf(bookingId)).status).toBe('cancelled')
      expect(await liveNumbers()).toBe(0)
      expect(await switchAudits()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            testMode: false,
            testCreditVoidedMinor: priceMinor,
            testCreditVoidedCount: 1,
          }),
        ]),
      )
    })

    it('what was spent stays spent; real money beside it stays', async () => {
      const { bookingId, priceMinor } = await testPaidCourt()
      await cancelToCredit(bookingId)
      await onJih((tx) => plantCredit(tx, JANA, 30000, new Date(NOW)))
      expect(await balanceOf()).toBe(priceMinor + 30000)

      await goLive()

      expect(await balanceOf()).toBe(30000)
      expect(await ledgerSum()).toBe(0)
    })

    it('after the switch a refund of test money cannot become credit: it goes back the way it came', async () => {
      // Paid in advance and played: nothing about it is owed, so the switch leaves it, and a refund can still be asked.
      const { paymentId, priceMinor } = await testPaidCourt()
      freezeDate(AFTER_D)
      await goLive()
      expect(await refundsOf(paymentId)).toEqual([])

      const res = await askRefund(paymentId, priceMinor, 'credit')

      expect(res.status).toBe(201)
      expect(await balanceOf()).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([
        expect.objectContaining({ target: 'original_method', tender: 'gateway', status: 'pending' }),
      ])
      expect(await ledgerSum()).toBe(0)
    })

    it('a product bought with test money can no longer be voided for money after the switch: no credit either', async () => {
      const product = await f.mix8({ name: `Mix 8 ${String((slot += 1))}` })
      const paymentId = startedId(
        await post(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`, 'test-customer').send({
          clientRequestId: randomUUID(),
          productId: product.id,
          channel: 'all',
          acceptTermsVersion: null,
        }),
      )
      await landed(paymentId)
      await goLive()

      const { orderId } = await onJih((tx) => tx.paymentPart.findFirstOrThrow({ where: { paymentId } }))
      const { id: passId } = await onJih((tx) => tx.pass.findFirstOrThrow({ where: { orderLine: { orderId } } }))
      const refused = await post(`/reception/passes/${passId}/void`, 'test-reception-refund').send({
        clientRequestId: randomUUID(),
        target: 'credit',
        reason: 'customer_request',
      })
      expect({ status: refused.status, code: (refused.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'HOLDING_VOID',
      })

      expect(await balanceOf()).toBe(0)
      expect(await refundsOf(paymentId)).toEqual([])
    })

    it('a test top-up whose gateway refund fails after the switch gives no credit back', async () => {
      const paymentId = await topUp(75000)
      const asked = await askRefund(paymentId, 25000, 'original_method').expect(201)
      const refundId = (asked.body as { id: string }[])[0]?.id ?? ''
      await goLive()
      expect(await balanceOf()).toBe(0)

      // What the sender does on the gateway's refusal.
      const failed = await onJih((tx) =>
        app.get(RefundsService, { strict: false }).reverseRefund(tx, refundId, ['pending'], {
          actor: { kind: 'system', staffId: null },
          updatedBy: null,
          now: new Date(),
        }),
      )
      expect(failed).toBe(true)

      expect(await onJih((tx) => tx.refund.findUniqueOrThrow({ where: { id: refundId } }))).toMatchObject({
        status: 'failed',
      })
      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('real credit beside test credit, and draws made in test mode (the Credit plan corrects §2.9)', () => {
    /** A court on D, held; its price decides every sum below. */
    const heldCourt = async () => {
      const held = await post(`/${BOOKINGS_PATH}`, 'test-customer')
        .send(squashAt(1 + (slot % 5), D, nextTime()))
        .expect(201)
      return held.body as { orderId: string; price: { fingerprint: string; totalMinor: number } }
    }
    /** Drawn whole from credit, online, in test mode. Answers the draw. */
    const drawn = async ({ orderId, price }: Awaited<ReturnType<typeof heldCourt>>) => {
      const res = await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/confirm`, 'test-customer').send({
        addOns: [],
        acceptTermsVersion: null,
        expectedFingerprint: price.fingerprint,
        remainder: 'credit',
        credit: { expectedMinor: price.totalMinor },
      })
      expect({ status: res.status < 300, body: res.status < 300 ? null : (res.body as unknown) }).toEqual({
        status: true,
        body: null,
      })
      const draw = await onJih((tx) =>
        tx.payment.findFirstOrThrow({ where: { tender: 'credit', parts: { some: { orderId } } } }),
      )
      expect(draw.testMode).toBe(true)
      return draw
    }
    const allowTopUps = (...amounts: number[]) =>
      onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: amounts } }))
    const plant = (amountMinor: number) => onJih((tx) => plantCredit(tx, JANA, amountMinor, new Date(NOW)))
    afterEach(() => allowTopUps(75000, 50000))

    it('real 500, test 500, a draw of 500 on a played court: the 500 left is the real money, and it stays', async () => {
      const court = await heldCourt()
      const p = court.price.totalMinor
      await allowTopUps(p)
      await plant(p)
      const topUpId = await topUp(p)
      await drawn(court)
      expect(await balanceOf()).toBe(p)
      freezeDate(AFTER_D)

      await goLive()

      expect(await balanceOf()).toBe(p)
      expect(
        (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: topUpId } }))).testCreditVoidedAt,
      ).not.toBeNull()
      expect(await ledgerSum()).toBe(0)
      expect(await switchAudits()).toEqual(
        expect.arrayContaining([expect.objectContaining({ testCreditVoidedMinor: 0, testCreditVoidedCount: 1 })]),
      )
    })

    it('part-spent: the draw takes test money first, the rest of it goes, the real money stays', async () => {
      const court = await heldCourt()
      const p = court.price.totalMinor
      await allowTopUps(2 * p)
      await plant(p)
      await topUp(2 * p)
      await drawn(court)
      expect(await balanceOf()).toBe(2 * p)
      freezeDate(AFTER_D)

      await goLive()

      expect(await balanceOf()).toBe(p)
      expect(await ledgerSum()).toBe(0)
    })

    it('over-spent: draws above the test money ate real money too, so what is left stays', async () => {
      const first = await heldCourt()
      const second = await heldCourt()
      const p = first.price.totalMinor
      await allowTopUps(p)
      await plant(p + second.price.totalMinor)
      await topUp(p)
      await drawn(first)
      await drawn(second)
      expect(await balanceOf()).toBe(p)
      freezeDate(AFTER_D)

      await goLive()

      expect(await balanceOf()).toBe(p)
      expect(await ledgerSum()).toBe(0)
    })

    it('credit from a refund of test money counts as test money in, the same way', async () => {
      const { bookingId, priceMinor: p } = await testPaidCourt()
      await cancelToCredit(bookingId)
      await plant(p)
      await drawn(await heldCourt())
      expect(await balanceOf()).toBe(p)
      freezeDate(AFTER_D)

      await goLive()

      expect(await balanceOf()).toBe(p)
      expect(await ledgerSum()).toBe(0)
    })

    it('a draw at the desk is real money: it spends nothing of the test money, which goes', async () => {
      const court = await heldCourt()
      const p = court.price.totalMinor
      await allowTopUps(p)
      await plant(p)
      await topUp(p)
      const draw = await drawn(court)
      await onJih((tx) => tx.payment.update({ where: { id: draw.id }, data: { testMode: false } }))
      freezeDate(AFTER_D)

      await goLive()

      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    describe('a refund of that played draw, once live', () => {
      const askCredit = (paymentId: string, amountMinor: number) => askRefund(paymentId, amountMinor, 'credit')
      const refusal = (res: request.Response) => ({
        status: res.status,
        code: (res.body as { code?: string }).code,
        details: (res.body as { details?: string[] }).details,
      })

      it('all of it was test money: refused, saying so, and nothing moves', async () => {
        const court = await heldCourt()
        const p = court.price.totalMinor
        await allowTopUps(p)
        await plant(p)
        await topUp(p)
        const draw = await drawn(court)
        freezeDate(AFTER_D)
        await goLive()
        const before = await transactionCount()

        expect(refusal(await askCredit(draw.id, p))).toEqual({ status: 409, code: 'REFUND_TEST_MONEY', details: ['0'] })

        expect(await balanceOf()).toBe(p)
        expect(await transactionCount()).toBe(before)
      })

      it('part of it was real: that part goes back to credit, once, and the rest is refused', async () => {
        const first = await heldCourt()
        const second = await heldCourt()
        const drawnMinor = first.price.totalMinor + second.price.totalMinor
        const real = Math.floor(second.price.totalMinor / 2)
        const testMinor = drawnMinor - real
        await allowTopUps(testMinor)
        await plant(drawnMinor)
        await topUp(testMinor)
        const drawOne = await drawn(first)
        const drawTwo = await drawn(second)
        freezeDate(AFTER_D)
        await goLive()
        expect(await balanceOf()).toBe(testMinor)

        expect(refusal(await askCredit(drawOne.id, real + 1))).toEqual({
          status: 409,
          code: 'REFUND_TEST_MONEY',
          details: [String(real)],
        })
        await askCredit(drawOne.id, real).expect(201)

        expect(await balanceOf()).toBe(testMinor + real)
        expect(refusal(await askCredit(drawTwo.id, 1))).toEqual({
          status: 409,
          code: 'REFUND_TEST_MONEY',
          details: ['0'],
        })
        expect(await ledgerSum()).toBe(0)
      })
    })

    it('the wallet reads it truthfully: a returned draw is a refund, a test refund taken back a correction', async () => {
      const { bookingId, priceMinor: p } = await testPaidCourt()
      await cancelToCredit(bookingId)
      const court = await heldCourt()
      await drawn(court)
      await goLive()

      const { body } = await request(server())
        .get(url(`/${WALLET_PATH}/${WALLET_ENTRIES_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect((body as { data: { kind: string; amountMinor: number }[] }).data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'refund', amountMinor: court.price.totalMinor }),
          expect.objectContaining({ kind: 'top_up_corrected', amountMinor: 0 - p }),
        ]),
      )
    })

    it('a pass bought wholly by a test top-up: voided, the draw back, and real credit beside it stays', async () => {
      const product = await f.mix8({ name: `Mix 8 ${String((slot += 1))}` })
      const whole = product.priceMinor
      await allowTopUps(whole)
      await plant(whole)
      const topUpId = await topUp(whole)
      await post(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`, 'test-customer')
        .send({
          clientRequestId: randomUUID(),
          productId: product.id,
          channel: 'all',
          acceptTermsVersion: null,
          credit: { expectedMinor: whole },
        })
        .expect(201)
      expect(await balanceOf()).toBe(whole)
      const pass = await onJih((tx) => tx.pass.findFirstOrThrow({ where: { productId: product.id } }))
      const { res, bookingIds } = await f.as('test-customer').checkout([{ n: 1 }], { passId: pass.id }, 'none')
      expect(res.status).toBeLessThan(300)
      const [courtId] = bookingIds

      await goLive()

      const voided = await onJih((tx) => tx.pass.findUniqueOrThrow({ where: { id: pass.id } }))
      expect(voided.voidedAt).not.toBeNull()
      expect(await balanceOf()).toBe(whole)
      expect(await bookingOf(courtId ?? '')).toMatchObject({ status: 'confirmed_unpaid' })
      expect(
        (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: topUpId } }))).testCreditVoidedAt,
      ).not.toBeNull()
      expect(await clearingOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(await switchAudits()).toEqual(
        expect.arrayContaining([expect.objectContaining({ testHoldingsVoidedCount: 1, testCreditVoidedMinor: whole })]),
      )
    })
  })

  describe('a refund of test money still in flight at the switch, failing after it', () => {
    /** Asked while on test, so `pending` at the switch; `amountMinor` defaults to the whole court. */
    const inFlight = async (amountMinor?: number) => {
      const court = await testPaidCourt()
      const asked = await askRefund(court.paymentId, amountMinor ?? court.priceMinor, 'original_method').expect(201)
      const refundId = (asked.body as { id: string }[])[0]?.id ?? ''
      await goLive()
      return { ...court, refundId }
    }
    const refundOf = (id: string) => onJih((tx) => tx.refund.findUniqueOrThrow({ where: { id } }))
    const stampOf = async (id: string) =>
      (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))).testCreditVoidedAt
    const expectTakenBack = async (court: Awaited<ReturnType<typeof inFlight>>) => {
      expect(await refundOf(court.refundId)).toMatchObject({ status: 'failed' })
      expect(await bookingOf(court.bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(court.bookingId)).toBe(court.priceMinor)
      expect(await stampOf(court.paymentId)).not.toBeNull()
      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await mine(court.paymentId)).toMatchObject({ outcome: 'failed' })
      await askRefund(court.paymentId, 1, 'original_method').expect(409)
    }
    const sender = () => app.get(RefundSender, { strict: false })

    it('refused by the gateway: the court stays unpaid, the payment stamped, no credit restored', async () => {
      const court = await inFlight()
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('refused')

      await sender().run(JIH)

      await expectTakenBack(court)
    })

    it('resolved as failed by a person: the same', async () => {
      const court = await inFlight()
      await onJih((tx) => tx.refund.update({ where: { id: court.refundId }, data: { status: 'needs_check' } }))

      await post(`/refunds/${court.refundId}/resolve`, 'test-reception-refund').send({ outcome: 'failed' }).expect(200)

      await expectTakenBack(court)
    })

    it('turned away until the limit: the same', async () => {
      jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      const court = await inFlight()
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('turned_away')

      await sender().run(JIH, new Date(new Date(NOW).getTime() + 3 * 24 * 60 * 60 * 1000))

      await expectTakenBack(court)
    })

    it('partial: what the switch took and what failed after it add up, and it owes the whole price', async () => {
      const court = await testPaidCourt()
      const part = Math.floor(court.priceMinor / 3)
      const asked = await askRefund(court.paymentId, part, 'original_method').expect(201)
      const refundId = (asked.body as { id: string }[])[0]?.id ?? ''
      await goLive()
      expect(await stampOf(court.paymentId)).not.toBeNull()
      expect(await outstandingOf(court.bookingId)).toBe(court.priceMinor)
      jest.spyOn(ComgateGateway.prototype, 'refund').mockResolvedValue('refused')

      await sender().run(JIH)

      await expectTakenBack({ ...court, refundId })
    })

    it('accepted after the switch: it simply ends, and the court still owes', async () => {
      const court = await inFlight()
      await sender().run(JIH)
      expect(await refundOf(court.refundId)).toMatchObject({ status: 'accepted' })
      expect(await bookingOf(court.bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('a test-paid court still to come', () => {
    it('goes back to unpaid at the switch, stays on the calendar, and owes its price', async () => {
      const { bookingId, paymentId, orderId, priceMinor } = await testPaidCourt()
      const receipts = (await mine(paymentId)).documents
      expect(receipts[0]?.number).toMatch(/^TEST-/)

      await goLive()

      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid', deletedAt: null })
      expect(await outstandingOf(bookingId)).toBe(priceMinor)
      expect(await ledgerSum()).toBe(0)
      expect(await clearingOf()).toBe(0)
      expect(await liveNumbers()).toBe(0)
      // What staff read: the status change, by the admin who switched, and the figures in the switch's audit entry.
      const events = await onJih((tx) =>
        tx.bookingEvent.findMany({ where: { bookingId, toStatus: 'confirmed_unpaid', fromStatus: 'confirmed_paid' } }),
      )
      expect(events).toEqual([expect.objectContaining({ actorKind: 'staff', actorAccountId: expect.any(String) })])
      expect(await switchAudits()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ testPaymentsVoidedMinor: priceMinor, testPaymentsVoidedCount: 1 }),
        ]),
      )
      // Its own record says it did not pay: the test receipt stays, and nothing more can be refunded of it.
      expect(await mine(paymentId)).toMatchObject({ outcome: 'failed', documents: receipts })
      await askRefund(paymentId, 1, 'credit').expect(409)
      const desk = await request(server())
        .get(url(`/reception/payments/${paymentId}`))
        .set(getAuthHeader('test-reception-refund'))
        .expect(200)
      expect(desk.body).toMatchObject({ refundableMinor: 0 })

      // And the customer can pay for it again, for real.
      const again = startedId(
        await post(`/${ME_PATH}/orders/${orderId}/payments`, 'test-customer').send({ channel: 'all' }),
      )
      expect(await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: again } }))).toMatchObject({
        testMode: false,
        amountMinor: priceMinor,
      })
    })

    it('cancelled after the switch: no refund, no credit, because nothing is left of the money', async () => {
      const { bookingId, paymentId } = await testPaidCourt()
      await goLive()

      expect((await cancelToCredit(bookingId)).status).toBeLessThan(300)

      expect((await bookingOf(bookingId)).status).toBe('cancelled')
      expect(await refundsOf(paymentId)).toEqual([])
      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('a court paid partly by real credit: the credit comes back, test credit does not, and it owes the price', async () => {
      await setCredit(JANA, 10000)
      const { bookingId, priceMinor } = await testPaidCourt({ credit: { expectedMinor: 10000 } })
      expect(await balanceOf()).toBe(0)

      await goLive()

      expect(await balanceOf()).toBe(10000)
      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(bookingId)).toBe(priceMinor)
      expect(await ledgerSum()).toBe(0)
    })

    it('a court drawn wholly from a test top-up: no real court is left paid by it, and the credit goes with it', async () => {
      await topUp(75000)
      await onJih((tx) => plantCredit(tx, JANA, 30000, new Date(NOW)))
      const held = await post(`/${BOOKINGS_PATH}`, 'test-customer')
        .send(squashAt(1, D, nextTime()))
        .expect(201)
      const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string; totalMinor: number } }
      const res = await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/confirm`, 'test-customer').send({
        addOns: [],
        acceptTermsVersion: null,
        expectedFingerprint: price.fingerprint,
        remainder: 'credit',
        credit: { expectedMinor: price.totalMinor },
      })
      expect({ status: res.status, body: res.status < 300 ? null : (res.body as unknown) }).toEqual({
        status: res.status < 300 ? res.status : 201,
        body: null,
      })
      const { id: bookingId } = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')

      await goLive()

      expect(await bookingOf(bookingId)).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await balanceOf()).toBe(30000)
      expect(await ledgerSum()).toBe(0)
    })
  })

  describe('a debt settled with test money', () => {
    const debtPaid = async () => {
      const bookingId = await bookViaApi(app, 'test-customer-trusted', squashAt(1 + (slot % 5), D, nextTime()))
      const { orderId } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      const { amountMinor } = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      freezeDate(AFTER_D)
      const paymentId = startedId(
        await post(`/${ME_PATH}/${MY_DEBT_PAYMENTS_PATH}`, 'test-customer-trusted').send({ channel: 'all' }),
      )
      await landed(paymentId)
      return { bookingId, paymentId, amountMinor }
    }
    const owedNow = () => onJih((tx) => app.get<Settlement>(SETTLEMENT).owedPastDue(tx, TRUSTED, new Date(AFTER_D)))

    it('is owed again from the switch', async () => {
      const { bookingId, paymentId, amountMinor } = await debtPaid()
      expect(await owedNow()).toBe(0)

      await goLive()

      expect(await owedNow()).toBe(amountMinor)
      expect(await outstandingOf(bookingId)).toBe(amountMinor)
      expect(await mine(paymentId, 'test-customer-trusted')).toMatchObject({ outcome: 'failed' })
      expect(await ledgerSum()).toBe(0)
      expect(await clearingOf()).toBe(0)
    })
  })

  describe('what the switch leaves as it is', () => {
    it('a court paid in advance and already played stays settled: it paid for no live booking', async () => {
      const { bookingId, paymentId } = await testPaidCourt()
      freezeDate(AFTER_D)

      await goLive()

      expect(await outstandingOf(bookingId)).toBe(0)
      expect(
        (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))).testCreditVoidedAt,
      ).toBeNull()
      expect((await mine(paymentId)).outcome).toBe('paid')
    })

    it('real money: a live desk payment on the same centre is never in the walk', async () => {
      const bookingId = await bookViaApi(app, 'test-customer-trusted', squashAt(1 + (slot % 5), D, nextTime()))
      const { orderId } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      const part = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      await post('/reception/payments', 'test-reception')
        .send({
          clientRequestId: randomUUID(),
          items: [{ duePartId: part.id, bookingId, amountMinor: part.amountMinor }],
          tenders: [{ tender: 'card_terminal', amountMinor: part.amountMinor }],
        })
        .expect(201)
      await goLive()
      expect(await outstandingOf(bookingId)).toBe(0)
      expect((await bookingOf(bookingId)).status).toBe('confirmed_paid')
    })
  })

  describe('a payout', () => {
    it('is refused while the credit holds test money from a refund, and nothing leaves the drawer', async () => {
      const { bookingId, priceMinor } = await testPaidCourt()
      await cancelToCredit(bookingId)
      expect(await balanceOf()).toBe(priceMinor)
      const before = await transactionCount()

      const res = await payout(JANA, priceMinor)

      expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({
        status: 409,
        code: 'CREDIT_TEST_MONEY',
      })
      expect(await balanceOf()).toBe(priceMinor)
      expect(await transactionCount()).toBe(before)
    })

    it('is refused while the credit holds a test top-up', async () => {
      await topUp(75000)
      const res = await payout(JANA, 75000)
      expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({
        status: 409,
        code: 'CREDIT_TEST_MONEY',
      })
      expect(await balanceOf()).toBe(75000)
    })

    it('after the switch pays out only the real money that stayed', async () => {
      const { bookingId } = await testPaidCourt()
      await cancelToCredit(bookingId)
      await topUp(75000)
      await onJih((tx) => plantCredit(tx, JANA, 12000, new Date(NOW)))

      await goLive()

      expect(await balanceOf()).toBe(12000)
      await payout(JANA, 12000).expect(201)
      expect(await balanceOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('real credit with no test money behind it, on a test centre, can still be paid out', async () => {
      await onJih((tx) => plantCredit(tx, JANA, 12000, new Date(NOW)))
      await payout(JANA, 12000).expect(201)
      expect(await balanceOf()).toBe(0)
    })
  })

  describe('the switch itself', () => {
    it('saving live again changes nothing: no transaction, no second status change', async () => {
      const { bookingId } = await testPaidCourt()
      await goLive()
      const before = await transactionCount()
      const version = (await bookingOf(bookingId)).version

      await switchMode(false).expect(200)

      expect(await transactionCount()).toBe(before)
      expect((await bookingOf(bookingId)).version).toBe(version)
    })

    it('a test checkout open at the switch shields no credit: nothing of it is left when it lapses', async () => {
      await topUp(75000)
      const { id: gatewayAccountId } = await onJih((tx) =>
        tx.paymentGatewayAccount.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } }),
      )
      const { id: started } = await onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: JANA,
            gatewayAccountId,
            provider: 'comgate',
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            testMode: true,
            creditReservedMinor: 20000,
          },
        }),
      )

      await goLive()

      expect(await balanceOf()).toBe(0)
      await onJih((tx) => tx.payment.update({ where: { id: started }, data: { status: 'cancelled' } }))
      expect(await balanceOf()).toBe(0)
      expect(await availableOf()).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })
  })
})
