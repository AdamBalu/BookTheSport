import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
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
  PAYMENT_REFRESH_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditAvailable, creditBalance } from '../../src/sales/ledger/balances'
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
/** When `beforeAll` connects the account. */
const CONNECTED_AT = '2026-11-01T09:00:00.000Z'
const D = '2026-11-12'
/** After every booking of D, so what was booked for D is past due. */
const AFTER_D = '2026-11-13T09:00:00.000Z'
const JANA = PEOPLE_IDS.jihCustomer
const TRUSTED = PEOPLE_IDS.jihTrusted
const [ACCOUNT, OTHER_ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ROTATED_SECRET = 'fake-secret-rotated-not-real'
const GATEWAY_URL = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
const STATUS_PATH = '/v2.0/payment/transId/'

type Kind = 'held booking' | 'later payment' | 'debt' | 'product order'
type Path = 'notification' | 'refresh'

const KINDS: Kind[] = ['held booking', 'later payment', 'debt', 'product order']
const PATHS: Path[] = ['notification', 'refresh']

interface Started {
  paymentId: string
  transId: string
  identity: TestUsername
  clockIso: string
  /** The order of a product or a later payment, or the held order. */
  orderId: string
  bookingId: string | null
  priceMinor: number
}

interface MyPayment {
  status: string
  outcome: string
  redirectUrl: string | null
  holdExpiresAt: string | null
  paidAt: string | null
  documents: { number: string }[]
  refunds: unknown[]
}

/**
 * "A test payment must never confirm a live booking" (payments design §5.3, plan's running notes), past the `test` flag's
 * comparison: a payment keeps the mode it started in, so its answer matches, and it lands on a centre that has gone live.
 */
describe('Test money landing after the switch to live', () => {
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
  const connect = (merchantId: string, secret: string) =>
    request(server()).put(GATEWAY_URL).set(getAuthHeader('test-centre-admin')).send({ merchantId, secret }).expect(200)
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
  const transIdOf = async (paymentId: string) =>
    (await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))).providerTransactionId ?? ''

  const heldBooking = async (extra: object = {}): Promise<Started> => {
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
    const { id: bookingId } = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId } }))
    return {
      paymentId,
      transId: await transIdOf(paymentId),
      identity: 'test-customer',
      clockIso: NOW,
      orderId,
      bookingId,
      priceMinor: price.totalMinor,
    }
  }
  /** A pay-later booking of the trusted customer. */
  const owedBooking = async () => {
    const bookingId = await bookViaApi(app, 'test-customer-trusted', squashAt(1 + (slot % 5), D, nextTime()))
    const { orderId } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
    const { amountMinor } = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
    return { bookingId, orderId, priceMinor: amountMinor }
  }
  const laterPayment = async (): Promise<Started> => {
    const { bookingId, orderId, priceMinor } = await owedBooking()
    const paymentId = startedId(
      await post(`/${ME_PATH}/orders/${orderId}/payments`, 'test-customer-trusted').send({ channel: 'all' }),
    )
    return {
      paymentId,
      transId: await transIdOf(paymentId),
      identity: 'test-customer-trusted',
      clockIso: NOW,
      orderId,
      bookingId,
      priceMinor,
    }
  }
  const debt = async (): Promise<Started> => {
    const { bookingId, orderId, priceMinor } = await owedBooking()
    freezeDate(AFTER_D)
    const paymentId = startedId(
      await post(`/${ME_PATH}/${MY_DEBT_PAYMENTS_PATH}`, 'test-customer-trusted').send({ channel: 'all' }),
    )
    return {
      paymentId,
      transId: await transIdOf(paymentId),
      identity: 'test-customer-trusted',
      clockIso: AFTER_D,
      orderId,
      bookingId,
      priceMinor,
    }
  }
  const productOrder = async (): Promise<Started> => {
    const product = await f.mix8({ name: `Mix 8 ${String((slot += 1))}` })
    const paymentId = startedId(
      await post(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`, 'test-customer').send({
        clientRequestId: randomUUID(),
        productId: product.id,
        channel: 'all',
        acceptTermsVersion: null,
      }),
    )
    const { orderId } = await onJih((tx) => tx.paymentPart.findFirstOrThrow({ where: { paymentId } }))
    return {
      paymentId,
      transId: await transIdOf(paymentId),
      identity: 'test-customer',
      clockIso: NOW,
      orderId,
      bookingId: null,
      priceMinor: product.priceMinor,
    }
  }
  const start: Record<Kind, () => Promise<Started>> = {
    'held booking': heldBooking,
    'later payment': laterPayment,
    debt,
    'product order': productOrder,
  }

  const noteOf = (payment: FakePayment | null) => {
    if (!payment) throw new Error('The fake knows no such payment.')
    return comgateFake.notificationOf(payment)
  }
  const statusCalls = (transId: string) =>
    comgateFake.requests.filter((call) => call.method === 'GET' && call.path === `${STATUS_PATH}${transId}.json`).length
  /** Past the 5 s between two asks of the return page. */
  const refresh = async ({ paymentId, identity, clockIso }: Started, secondsLater = 6) => {
    freezeDate(new Date(Date.parse(clockIso) + secondsLater * 1000).toISOString())
    const res = await post(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`, identity).expect(200)
    return res.body as MyPayment
  }
  const readMine = async ({ paymentId, identity }: Started) =>
    (
      await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}/${paymentId}`))
        .set(getAuthHeader(identity))
        .expect(200)
    ).body as MyPayment
  const eventsOf = (transId: string) =>
    onJih((tx) =>
      tx.paymentGatewayEvent.findMany({
        where: { providerEventKey: { startsWith: `${transId}:` } },
        select: { providerEventKey: true, outcome: true },
        orderBy: { id: 'asc' },
      }),
    )
  const ledgerSum = async () =>
    Number(
      (await onJih((tx) => tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })))._sum
        .amountMinor ?? 0,
    )
  /** Everything that says money was recorded, for the whole centre: nothing of this may move. */
  const moneyFacts = () =>
    onJih(async (tx) => ({
      transactions: await tx.ledgerTransaction.count(),
      documents: await tx.billingDocument.count(),
      refunds: await tx.refund.count(),
      series: await tx.numberSeries.findMany({
        select: { kind: true, nextNumber: true },
        where: { centreId: JIH },
        orderBy: { kind: 'asc' },
      }),
    }))
  const outstandingOf = (bookingId: string) =>
    onJih(async (tx) => (await app.get<Settlement>(SETTLEMENT).outstandingByBooking(tx, [bookingId])).get(bookingId))
  const bookingOf = (bookingId: string) => onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
  const mailsOf = (orderId: string) =>
    onJih(async (tx) =>
      (
        await tx.notificationOutbox.findMany({
          where: { payload: { path: ['orderId'], equals: orderId } },
          select: { kind: true },
        })
      ).map(({ kind }) => kind),
    )
  const passesOf = (orderId: string) => onJih((tx) => tx.pass.count({ where: { orderLine: { orderId } } }))

  /** What a refused payment leaves, by what it was for. */
  const expectNothingDelivered = async (kind: Kind, started: Started) => {
    const { orderId, bookingId, priceMinor } = started
    const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: started.paymentId } }))
    expect(payment).toMatchObject({ status: 'failed', paidAt: null, ledgerTransactionId: null, testMode: true })
    if (kind === 'held booking') {
      expect(await bookingOf(bookingId ?? '')).toMatchObject({ status: 'expired' })
      expect((await onJih((tx) => tx.order.findUniqueOrThrow({ where: { id: orderId } }))).status).toBe('cancelled')
      expect(await mailsOf(orderId)).toEqual(['booking_expired'])
    }
    if (kind === 'later payment' || kind === 'debt') {
      expect(await bookingOf(bookingId ?? '')).toMatchObject({ status: 'confirmed_unpaid' })
      expect(await outstandingOf(bookingId ?? '')).toBe(priceMinor)
      expect(await mailsOf(orderId)).not.toContain('booking_expired')
    }
    if (kind === 'debt') {
      const owed = await onJih((tx) => app.get<Settlement>(SETTLEMENT).owedPastDue(tx, TRUSTED, new Date(AFTER_D)))
      expect(owed).toBe(priceMinor)
    }
    if (kind === 'product order') expect(await passesOf(orderId)).toBe(0)
  }
  /** What the customer's return page reads: a failed payment, no "Zaplaceno", no way back to a dead gateway page. */
  const expectReadsFailed = (answer: MyPayment) => {
    expect(answer).toMatchObject({
      status: 'failed',
      outcome: 'failed',
      redirectUrl: null,
      holdExpiresAt: null,
      paidAt: null,
      documents: [],
      refunds: [],
    })
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    // Before every frozen moment below: a rotation made under `NOW` must be the merchant's newest row (plan P12).
    freezeDate(CONNECTED_AT)
    try {
      await connect(ACCOUNT.merchant, ACCOUNT.secret)
    } finally {
      jest.useRealTimers()
    }
    await onJih(freeTheCourts)
    await onJih((tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [75000] } }),
    )
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    await neverWentLive(db, JIH)
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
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

  describe.each(KINDS)('a %s', (kind) => {
    it('by the notification: refused, nothing recorded, and the replay changes nothing', async () => {
      const started = await start[kind]()
      await goLive()
      const before = await moneyFacts()
      const sum = await ledgerSum()
      const warn = jest.spyOn(app.get(CustomLogger, { strict: false }), 'warn')
      const note = noteOf(comgateFake.pay(started.transId))

      await push(note).expect(200)

      await expectNothingDelivered(kind, started)
      expectReadsFailed(await readMine(started))
      expect(await moneyFacts()).toEqual(before)
      expect(await ledgerSum()).toBe(sum)
      expect(sum).toBe(0)
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PAYMENT_TEST_AFTER_LIVE', paymentId: started.paymentId }),
      )
      expect(await eventsOf(started.transId)).toEqual([
        { providerEventKey: `${started.transId}:PAID`, outcome: 'processed' },
      ])

      // The same push: answered from the stamp, nothing asked, nothing changed.
      const asked = statusCalls(started.transId)
      const replay = await push(note).expect(200)
      expect(replay.text).toBe('OK')
      expect(statusCalls(started.transId)).toBe(asked)
      await expectNothingDelivered(kind, started)
      expect(await moneyFacts()).toEqual(before)
      expect((await eventsOf(started.transId)).map(({ outcome }) => outcome)).toEqual(['processed'])
    })

    it('by the refresh: refused and answered as failed; a push after it is a duplicate', async () => {
      const started = await start[kind]()
      await goLive()
      const before = await moneyFacts()
      const note = noteOf(comgateFake.pay(started.transId))

      expectReadsFailed(await refresh(started))

      await expectNothingDelivered(kind, started)
      expect(await moneyFacts()).toEqual(before)
      expect(await ledgerSum()).toBe(0)

      // A failed payment is past the return page's asking, and the push it never had finds nothing to do.
      const asked = statusCalls(started.transId)
      expectReadsFailed(await refresh(started, 12))
      expect(statusCalls(started.transId)).toBe(asked)
      await push(note).expect(200)
      expect(await eventsOf(started.transId)).toEqual([
        { providerEventKey: `${started.transId}:PAID`, outcome: 'duplicate' },
      ])
      await expectNothingDelivered(kind, started)
      expect(await moneyFacts()).toEqual(before)
    })

    it.each(PATHS)(
      'landed before the switch by the %s: what arrives after the switch changes nothing',
      async (path) => {
        const started = await start[kind]()
        const note = noteOf(comgateFake.pay(started.transId))
        const landed =
          path === 'notification' ? (await push(note).expect(200), await readMine(started)) : await refresh(started)
        expect(landed).toMatchObject({ status: 'paid', outcome: 'paid' })
        const [receipt] = landed.documents
        expect(receipt?.number).toMatch(/^TEST-/)
        await goLive()
        const before = await moneyFacts()
        const booking = started.bookingId === null ? null : await bookingOf(started.bookingId)
        // The switch has dealt with it, once (test-money-at-switch, test-holdings-at-switch): a court or a debt owes again,
        // a product is voided with no refund.
        const outcome = 'failed'
        const bookingStatus = kind === 'debt' ? 'completed' : 'confirmed_unpaid'
        if (booking !== null) expect(booking.status).toBe(bookingStatus)

        await push(note).expect(200)
        await app.get(PaymentConfirmer, { strict: false }).sync(JIH, started.paymentId, 'reconcile')

        expect(await readMine(started)).toMatchObject({ status: 'paid', outcome, documents: landed.documents })
        expect(await moneyFacts()).toEqual(before)
        if (booking !== null)
          expect(await bookingOf(booking.id)).toMatchObject({ status: bookingStatus, version: booking.version })
        if (kind === 'product order') expect(await passesOf(started.orderId)).toBe(1)
        expect(await ledgerSum()).toBe(0)
      },
    )
  })

  describe('a held booking', () => {
    it('frees its time at once: another customer can hold the same court', async () => {
      slot += 1
      const body = squashAt(2, D, '21:00')
      const held = await post(`/${BOOKINGS_PATH}`, 'test-customer').send(body).expect(201)
      const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string } }
      const paymentId = startedId(
        await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`, 'test-customer').send({
          channel: 'all',
          addOns: [],
          expectedFingerprint: price.fingerprint,
          acceptTermsVersion: null,
        }),
      )
      await post(`/${BOOKINGS_PATH}`, 'test-customer-trusted').send(body).expect(409)
      await goLive()
      await push(noteOf(comgateFake.pay(await transIdOf(paymentId)))).expect(200)
      await post(`/${BOOKINGS_PATH}`, 'test-customer-trusted').send(body).expect(201)
    })

    it('by the reconcile task too: one path, and asking again is a duplicate', async () => {
      const started = await heldBooking()
      await goLive()
      comgateFake.pay(started.transId)
      const confirmer = app.get(PaymentConfirmer, { strict: false })
      expect(await confirmer.sync(JIH, started.paymentId, 'reconcile')).toBe('processed')
      await expectNothingDelivered('held booking', started)
      expect(await confirmer.sync(JIH, started.paymentId, 'reconcile')).toBe('duplicate')
      await expectNothingDelivered('held booking', started)
    })

    it('money the customer cancelled locally, landing after the switch, still reads failed and the hold is lost', async () => {
      const started = await heldBooking()
      await push(noteOf(comgateFake.cancelByPayer(started.transId))).expect(200)
      expect(await readMine(started)).toMatchObject({ status: 'cancelled' })
      await goLive()
      const before = await moneyFacts()

      await push(noteOf(comgateFake.payLate(started.transId))).expect(200)

      await expectNothingDelivered('held booking', started)
      expectReadsFailed(await readMine(started))
      expect(await moneyFacts()).toEqual(before)
    })

    it('money of an attempt given up, landing after the switch, leaves the hold a live attempt is keeping', async () => {
      const started = await heldBooking()
      await push(noteOf(comgateFake.cancelByPayer(started.transId))).expect(200)
      await goLive()
      const { price } = await request(server())
        .get(url(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${started.orderId}`))
        .set(getAuthHeader('test-customer'))
        .then((res) => res.body as { price: { fingerprint: string } })
      const liveId = startedId(
        await post(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${started.orderId}/${ORDER_PAY_PATH}`, 'test-customer').send({
          channel: 'all',
          addOns: [],
          expectedFingerprint: price.fingerprint,
          acceptTermsVersion: null,
        }),
      )
      expect(await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: liveId } }))).toMatchObject({
        status: 'pending',
        testMode: false,
      })

      await push(noteOf(comgateFake.payLate(started.transId))).expect(200)

      expect(await readMine(started)).toMatchObject({ status: 'failed', outcome: 'failed' })
      expect(await bookingOf(started.bookingId ?? '')).toMatchObject({ status: 'held' })
      await push(noteOf(comgateFake.pay(await transIdOf(liveId)))).expect(200)
      expect(await bookingOf(started.bookingId ?? '')).toMatchObject({ status: 'confirmed_paid' })
      expect(await ledgerSum()).toBe(0)
    })

    it('gives the credit it reserved back to the customer, and draws nothing', async () => {
      const at = new Date(NOW)
      await onJih(async (tx) => {
        const current = await creditBalance(tx, JANA)
        await plantCredit(tx, JANA, 10_000 - current, at)
      })
      const started = await heldBooking({ credit: { expectedMinor: 10_000 } })
      const available = () => onJih((tx) => creditAvailable(tx, JANA, at))
      expect(await available()).toBe(0)
      await goLive()

      await push(noteOf(comgateFake.pay(started.transId))).expect(200)

      await expectNothingDelivered('held booking', started)
      expect(await available()).toBe(10_000)
      expect(await onJih((tx) => creditBalance(tx, JANA))).toBe(10_000)
      expect(await onJih((tx) => tx.payment.count({ where: { tender: 'credit', paidAt: { not: null } } }))).toBe(0)
    })
  })

  describe('a later payment', () => {
    it('leaves the customer free to pay again, for real this time', async () => {
      const started = await laterPayment()
      await goLive()
      await push(noteOf(comgateFake.pay(started.transId))).expect(200)

      const again = startedId(
        await post(`/${ME_PATH}/orders/${started.orderId}/payments`, 'test-customer-trusted').send({ channel: 'all' }),
      )
      expect(await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: again } }))).toMatchObject({
        status: 'pending',
        testMode: false,
      })
    })
  })

  describe('which account decides', () => {
    const payAndPush = async (transId: string) => push(noteOf(comgateFake.pay(transId))).expect(200)

    it("a rotation left the pinned row archived in test mode: the centre's live account still refuses a booking", async () => {
      const started = await heldBooking()
      allowLive()
      comgateFake.setAccount(ACCOUNT.merchant, ROTATED_SECRET)
      await connect(ACCOUNT.merchant, ROTATED_SECRET)
      await switchMode(false).expect(200)
      try {
        await payAndPush(started.transId)
        await expectNothingDelivered('held booking', started)
      } finally {
        await neverWentLive(db, JIH)
        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        await connect(ACCOUNT.merchant, ACCOUNT.secret)
      }
    })

    it('the same rotation: a test top-up is voided as it lands, no credit left behind (credit design §2.9)', async () => {
      const before = await onJih((tx) => creditBalance(tx, JANA))
      const paymentId = startedId(
        await post(`/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`, 'test-customer').send({
          amountMinor: 75000,
          channel: 'all',
        }),
      )
      const transId = await transIdOf(paymentId)
      allowLive()
      comgateFake.setAccount(ACCOUNT.merchant, ROTATED_SECRET)
      await connect(ACCOUNT.merchant, ROTATED_SECRET)
      await switchMode(false).expect(200)
      try {
        await payAndPush(transId)
        const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
        expect(payment.status).toBe('paid')
        expect(payment.testCreditVoidedAt).not.toBeNull()
        expect(await onJih((tx) => creditBalance(tx, JANA))).toBe(before)
        expect(await ledgerSum()).toBe(0)
      } finally {
        await neverWentLive(db, JIH)
        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        await connect(ACCOUNT.merchant, ACCOUNT.secret)
      }
    })

    it('another merchant connected, still in test mode: nothing went live, so the payment confirms', async () => {
      const started = await heldBooking()
      await connect(OTHER_ACCOUNT.merchant, OTHER_ACCOUNT.secret)
      try {
        await payAndPush(started.transId)
        expect(await readMine(started)).toMatchObject({ status: 'paid', outcome: 'paid' })
        expect(await bookingOf(started.bookingId ?? '')).toMatchObject({ status: 'confirmed_paid' })
      } finally {
        await connect(ACCOUNT.merchant, ACCOUNT.secret)
      }
    })

    it("another centre's live account changes nothing here", async () => {
      const SEVER_ACCOUNT = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: CENTRE_IDS.sever,
            provider: 'comgate',
            merchantId: 'sever-live-merchant',
            secretCiphertext: Buffer.from('not-a-secret'),
            keyRef: 'sever-key',
            testMode: false,
          },
        }),
      )
      try {
        const started = await heldBooking()
        await payAndPush(started.transId)
        expect(await bookingOf(started.bookingId ?? '')).toMatchObject({ status: 'confirmed_paid' })
      } finally {
        await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.paymentGatewayAccount.delete({ where: { id: SEVER_ACCOUNT.id } }),
        )
      }
    })
  })
})
