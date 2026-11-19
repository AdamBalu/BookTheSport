import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { Prisma } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { DocumentService } from '../../src/documents/document.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import { COMGATE_NOTIFY_PATH, ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { BillingDocumentsRenderStep } from '../../src/payments/documents/billing-documents-render.step'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PaymentPostingService } from '../../src/sales/payments/payment-posting.service'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS, FakePayment } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court } from '../utils/my-bookings.utils'

const JIH = CENTRE_IDS.jih
const NOW = '2026-11-10T09:00:00.000Z'
/** When `beforeAll` connects the account. */
const CONNECTED_AT = '2026-11-01T09:00:00.000Z'
const D = '2026-11-12'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ROTATED_SECRET = 'fake-secret-rotated-not-real'
const STATUS_PATH = '/v2.0/payment/transId/'

interface Started {
  orderId: string
  paymentId: string
  transId: string
}

/** The notification route (XC-9, payments design §5.2, §11.1, plan P12). */
describe('POST /payments/comgate/notify', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const push = (body: object, slug = 'jih') =>
    request(server())
      .post(centreUrl(slug, `/${COMGATE_NOTIFY_PATH}`))
      .send(body)

  /** A held order with its online payment started, as the customer's page does it. */
  const started = async (): Promise<Started> => {
    slot += 1
    const held = await request(server())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1 + (slot % 3))],
        startsAt: jihAt(D, `${String(7 + (slot % 14)).padStart(2, '0')}:00`).toISOString(),
        minutes: 60,
      })
      .expect(201)
    const { orderId, price } = held.body as { orderId: string; price: { fingerprint: string } }
    const start = await request(server())
      .post(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ channel: 'all', addOns: [], expectedFingerprint: price.fingerprint, acceptTermsVersion: null })
      .expect(201)
    const { paymentId } = start.body as { paymentId: string }
    const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    return { orderId, paymentId, transId: payment.providerTransactionId ?? '' }
  }
  const noteOf = (payment: FakePayment | null) => {
    if (!payment) throw new Error('The fake knows no such payment.')
    return comgateFake.notificationOf(payment)
  }
  /** The push of a payment the payer has just paid. */
  const paidNote = (transId: string) => noteOf(comgateFake.pay(transId))

  const eventsOf = (transId: string) =>
    onJih((tx) =>
      tx.paymentGatewayEvent.findMany({
        where: { providerEventKey: { startsWith: `${transId}:` } },
        select: { providerEventKey: true, paymentId: true, outcome: true, processedAt: true, sourceIp: true },
        orderBy: { id: 'asc' },
      }),
    )
  const paymentOf = (id: string) => onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))
  const statusOf = async (id: string) => (await paymentOf(id)).status
  const bookingStatus = (orderId: string) =>
    onJih(async (tx) => (await tx.booking.findFirstOrThrow({ where: { orderId } })).status)
  const moneyOf = (paymentId: string) =>
    onJih(async (tx) => ({
      transactions: await tx.ledgerTransaction.count({ where: { kind: 'payment', payment: { id: paymentId } } }),
      documents: await tx.billingDocument.count({ where: { paymentId } }),
    }))
  const statusCalls = (transId: string) =>
    comgateFake.requests.filter((call) => call.method === 'GET' && call.path === `${STATUS_PATH}${transId}.json`).length
  const expectEmpty = (res: request.Response) => {
    expect(res.text).toBe('')
    expect(res.body).toEqual({})
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await seedDefaultNumberSeries(db)
    await onJih((tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      return tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
    })
    comgateFake.reset()
    // Before every frozen moment below: a rotation made under `NOW` must be the merchant's newest row (plan P12).
    freezeDate(CONNECTED_AT)
    try {
      await request(server())
        .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
    } finally {
      jest.useRealTimers()
    }
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('who may send one', () => {
    it('a wrong secret: 403, empty, nothing written', async () => {
      const { paymentId, transId } = await started()
      const note = paidNote(transId)
      const before = comgateFake.requests.length
      expectEmpty(await push({ ...note, secret: 'wrong' }).expect(403))
      expect(await eventsOf(transId)).toEqual([])
      expect(comgateFake.requests).toHaveLength(before)
      expect(await statusOf(paymentId)).toBe('pending')
    })

    it('an unknown merchant answers the same 403, with the right secret too', async () => {
      const { paymentId, transId } = await started()
      const note = paidNote(transId)
      expectEmpty(await push({ ...note, merchant: 'no-such-merchant' }).expect(403))
      expect(await eventsOf(transId)).toEqual([])
      expect(await statusOf(paymentId)).toBe('pending')
    })

    it("another centre's address finds nothing of this merchant: 403, and no event in either centre", async () => {
      const { paymentId, transId } = await started()
      expectEmpty(await push(paidNote(transId), 'sever').expect(403))
      expect(await eventsOf(transId)).toEqual([])
      expect(
        await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.paymentGatewayEvent.count({ where: { providerEventKey: { startsWith: `${transId}:` } } }),
        ),
      ).toBe(0)
      expect(await statusOf(paymentId)).toBe('pending')
    })

    it('a push under a rotated secret passes, the old secret no longer does (P12)', async () => {
      const { orderId, paymentId, transId } = await started()
      const rotate = (secret: string) =>
        request(server())
          .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
          .set(getAuthHeader('test-centre-admin'))
          .send({ merchantId: ACCOUNT.merchant, secret })
          .expect(200)
      comgateFake.setAccount(ACCOUNT.merchant, ROTATED_SECRET)
      await rotate(ROTATED_SECRET)
      try {
        const note = paidNote(transId)
        expect(note.secret).toBe(ROTATED_SECRET)
        await push({ ...note, secret: ACCOUNT.secret }).expect(403)
        await push(note).expect(200)
        expect(await statusOf(paymentId)).toBe('paid')
        expect(await bookingStatus(orderId)).toBe('confirmed_paid')
      } finally {
        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        await rotate(ACCOUNT.secret)
      }
    })
  })

  describe('what it may hold (§13.2)', () => {
    it('every optional field and an unknown one, as JSON: 200 OK, never a 400 from the whitelist', async () => {
      const { orderId, paymentId, transId } = await started()
      const note = paidNote(transId)
      expect(note).toHaveProperty('undocumentedFutureField')
      const res = await push(note).expect(200)
      expect(res.text).toBe('OK')
      expect(res.headers['content-type']).toContain('text/plain')
      expect(await statusOf(paymentId)).toBe('paid')
      expect(await bookingStatus(orderId)).toBe('confirmed_paid')
      expect(await eventsOf(transId)).toEqual([
        {
          providerEventKey: `${transId}:PAID`,
          paymentId,
          outcome: 'processed',
          processedAt: expect.any(Date),
          sourceIp: expect.stringContaining('127.0.0.1'),
        },
      ])
    })

    it('the same as a form', async () => {
      const { paymentId, transId } = await started()
      const res = await request(server())
        .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
        .type('form')
        .send(paidNote(transId))
        .expect(200)
      expect(res.text).toBe('OK')
      expect(await statusOf(paymentId)).toBe('paid')
    })

    it.each([
      ['no fields', () => push({})],
      ['a missing transaction', () => push({ merchant: ACCOUNT.merchant, secret: ACCOUNT.secret, status: 'PAID' })],
      ['a list', () => push([1, 2])],
      [
        'broken JSON',
        () =>
          request(server())
            .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
            .set('Content-Type', 'application/json')
            .send('{"merchant":'),
      ],
      ['more than 64 KB', () => push({ transId: 'x', pad: 'x'.repeat(64 * 1024) })],
    ])('%s: 400, empty', async (_case, send) => {
      expectEmpty(await send().expect(400))
    })

    it('takes a body up to its limit', async () => {
      const { paymentId, transId } = await started()
      await push({ ...paidNote(transId), pad: 'x'.repeat(60 * 1024) }).expect(200)
      expect(await statusOf(paymentId)).toBe('paid')
    })
  })

  describe('only the status answer decides', () => {
    it('a forged PAID where the gateway says pending: nothing but the event, and the real push still works', async () => {
      const { orderId, paymentId, transId } = await started()
      const forged = { merchant: ACCOUNT.merchant, secret: ACCOUNT.secret, transId, status: 'PAID', price: '1' }
      expect((await push(forged).expect(200)).text).toBe('OK')
      expect(await statusOf(paymentId)).toBe('pending')
      expect(await bookingStatus(orderId)).toBe('held')
      expect(await moneyOf(paymentId)).toEqual({ transactions: 0, documents: 0 })
      expect(await eventsOf(transId)).toEqual([
        expect.objectContaining({ providerEventKey: `${transId}:PAID`, outcome: null, processedAt: null }),
      ])

      // A pending answer burns nothing: the genuine PAID has the same key.
      await push(paidNote(transId)).expect(200)
      expect(await statusOf(paymentId)).toBe('paid')
      expect(await moneyOf(paymentId)).toEqual({ transactions: 1, documents: 1 })
      expect(await eventsOf(transId)).toEqual([expect.objectContaining({ outcome: 'processed' })])
    })

    it('a forged amount and test flag change nothing: the stored figures stand', async () => {
      const { paymentId, transId } = await started()
      const { amountMinor, testMode } = await paymentOf(paymentId)
      await push({ ...paidNote(transId), price: '1', curr: 'EUR', test: String(!testMode) }).expect(200)
      expect(await paymentOf(paymentId)).toMatchObject({ status: 'paid', amountMinor, testMode })
    })

    it.each([
      ['amount', { amountMinor: 1 }],
      ['test: a test payment on a live booking', { testMode: false }],
    ])('the gateway answers another %s: mismatch, nothing applied, error log', async (_field, change) => {
      const { orderId, paymentId, transId } = await started()
      const note = paidNote(transId)
      await onJih(async (tx) => {
        await tx.payment.update({ where: { id: paymentId }, data: change })
        await tx.paymentGatewayAccount.updateMany({ where: { archivedAt: null }, data: { testMode: false } })
      })
      const capture = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      try {
        expect((await push(note).expect(200)).text).toBe('OK')
      } finally {
        await onJih((tx) =>
          tx.paymentGatewayAccount.updateMany({ where: { archivedAt: null }, data: { testMode: true } }),
        )
      }
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ code: 'PAYMENT_MISMATCH', paymentId }))
      expect(await statusOf(paymentId)).toBe('pending')
      expect(await bookingStatus(orderId)).toBe('held')
      expect(await moneyOf(paymentId)).toEqual({ transactions: 0, documents: 0 })
      expect(await eventsOf(transId)).toEqual([
        expect.objectContaining({ outcome: 'mismatch', processedAt: expect.any(Date) }),
      ])
    })

    it('a payment keeps its own mode: a test payment after the account went live is asked as test, and refused', async () => {
      const { orderId, paymentId, transId } = await started()
      const note = paidNote(transId)
      await onJih((tx) =>
        tx.paymentGatewayAccount.updateMany({
          where: { archivedAt: null },
          data: { testMode: false, wentLiveAt: new Date() },
        }),
      )
      try {
        await push(note).expect(200)
      } finally {
        await onJih((tx) =>
          tx.paymentGatewayAccount.updateMany({
            where: { archivedAt: null },
            data: { testMode: true, wentLiveAt: null },
          }),
        )
      }
      // Asked as test: a live question would read as a mismatch. The whole answer is in test-money-after-live.
      expect(await eventsOf(transId)).toEqual([expect.objectContaining({ outcome: 'processed' })])
      expect(await paymentOf(paymentId)).toMatchObject({ status: 'failed', testMode: true })
      expect(await bookingStatus(orderId)).toBe('expired')
      expect(await moneyOf(paymentId)).toEqual({ transactions: 0, documents: 0 })
    })

    it('a cancelled payment: cancelled, and a later forged CANCELLED after PAID changes nothing', async () => {
      const first = await started()
      await push(noteOf(comgateFake.cancelByPayer(first.transId))).expect(200)
      expect(await statusOf(first.paymentId)).toBe('cancelled')
      expect(await eventsOf(first.transId)).toEqual([expect.objectContaining({ outcome: 'processed' })])

      const second = await started()
      const paid = paidNote(second.transId)
      await push(paid).expect(200)
      await push({ ...paid, status: 'CANCELLED' }).expect(200)
      expect(await statusOf(second.paymentId)).toBe('paid')
      expect(await moneyOf(second.paymentId)).toEqual({ transactions: 1, documents: 1 })
      expect((await eventsOf(second.transId)).map(({ outcome }) => outcome)).toEqual(['processed', 'duplicate'])
    })

    it('AUTHORIZED: logged, answered OK, nothing applied', async () => {
      const { paymentId, transId } = await started()
      const warn = jest.spyOn(app.get(CustomLogger, { strict: false }), 'warn')
      const note = paidNote(transId)
      jest.spyOn(comgateFake, 'handle').mockReturnValue({
        status: 200,
        body: {
          code: 0,
          message: 'OK',
          status: 'AUTHORIZED',
          price: note.price,
          curr: note.curr,
          refId: note.refId,
          test: note.test,
          transId,
        },
      })
      expect((await push({ ...note, status: 'AUTHORIZED' }).expect(200)).text).toBe('OK')
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'PAYMENT_NOTIFY_AUTHORIZED', paymentId }))
      expect(await statusOf(paymentId)).toBe('pending')
    })

    it('an unknown transaction: 200, `ignored_unknown`, the gateway is not asked', async () => {
      const { transId } = await started()
      const note = { ...paidNote(transId), transId: 'SOMEBODY-ELSES-SHOP' }
      const before = comgateFake.requests.length
      expect((await push(note).expect(200)).text).toBe('OK')
      await push(note).expect(200)
      expect(comgateFake.requests).toHaveLength(before)
      expect(await eventsOf('SOMEBODY-ELSES-SHOP')).toEqual([
        expect.objectContaining({ paymentId: null, outcome: 'ignored_unknown', processedAt: expect.any(Date) }),
      ])
    })
  })

  describe('exactly once', () => {
    it('the same notification twice: one transaction, one receipt, one mail, and the gateway asked once', async () => {
      const { orderId, paymentId, transId } = await started()
      const note = paidNote(transId)
      await push(note).expect(200)
      expect((await push(note).expect(200)).text).toBe('OK')
      expect(statusCalls(transId)).toBe(1)
      expect(await moneyOf(paymentId)).toEqual({ transactions: 1, documents: 1 })
      const render = new BillingDocumentsRenderStep(
        app.get(TenantDb),
        app.get(DocumentService, { strict: false }),
        app.get(DocumentBytes, { strict: false }),
        app.get(CustomLogger, { strict: false }),
      )
      await render.run(JIH)
      await push(note).expect(200)
      await render.run(JIH)
      const [confirmed, receipts] = await onJih(async (tx) => {
        const { id } = await tx.billingDocument.findFirstOrThrow({ where: { paymentId } })
        return Promise.all([
          tx.notificationOutbox.count({ where: { kind: 'booking_confirmed', payload: { equals: { orderId } } } }),
          tx.notificationOutbox.count({ where: { kind: 'payment_receipt', dedupeKey: { endsWith: id } } }),
        ])
      })
      expect({ confirmed, receipts }).toEqual({ confirmed: 1, receipts: 1 })
      expect(await eventsOf(transId)).toHaveLength(1)
    })

    it('a database error is logged by its name and code: what the database said can name a customer', async () => {
      const { transId } = await started()
      const capture = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      const failing = 'Failing row contains (a.customer@example.test, 603123456).'
      jest
        .spyOn(PaymentConfirmer.prototype, 'sync')
        .mockRejectedValueOnce(new Prisma.PrismaClientUnknownRequestError(failing, { clientVersion: 'test' }))
        .mockRejectedValueOnce(
          new Prisma.PrismaClientKnownRequestError(failing, { code: 'P2010', clientVersion: 'test' }),
        )
      const note = paidNote(transId)
      await push(note).expect(503)
      await push(note).expect(503)
      expect(JSON.stringify(capture.mock.calls)).not.toContain('a.customer@example.test')
      expect(capture.mock.calls.map(([payload]) => (payload as unknown as { reason: string }).reason)).toEqual([
        'PrismaClientUnknownRequestError',
        'PrismaClientKnownRequestError P2010',
      ])
    })

    it('the status API down: 503, the event stays open, and the retry works', async () => {
      const { orderId, paymentId, transId } = await started()
      const note = paidNote(transId)
      const down = jest.spyOn(comgateFake, 'handle').mockReturnValue({ status: 500, body: { code: 1500 } })
      const capture = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      expectEmpty(await push(note).expect(503))
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ code: 'PAYMENT_NOTIFY_FAILED' }))
      expect(await eventsOf(transId)).toEqual([expect.objectContaining({ outcome: null, processedAt: null })])
      expect(await statusOf(paymentId)).toBe('pending')
      down.mockRestore()

      await push(note).expect(200)
      expect(await statusOf(paymentId)).toBe('paid')
      expect(await bookingStatus(orderId)).toBe('confirmed_paid')
      expect(await eventsOf(transId)).toEqual([expect.objectContaining({ outcome: 'processed' })])
    })

    it('the apply failing: 503, rolled back whole, the event stays open, and the retry works', async () => {
      const { paymentId, transId } = await started()
      const note = paidNote(transId)
      const failing = jest
        .spyOn(app.get(PaymentPostingService, { strict: false }), 'settle')
        .mockRejectedValueOnce(new Error('The database went away.'))
      jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      expectEmpty(await push(note).expect(503))
      expect(await statusOf(paymentId)).toBe('pending')
      expect(await eventsOf(transId)).toEqual([expect.objectContaining({ outcome: null, processedAt: null })])
      failing.mockRestore()

      await push(note).expect(200)
      expect(await statusOf(paymentId)).toBe('paid')
      expect(await moneyOf(paymentId)).toEqual({ transactions: 1, documents: 1 })
    })
  })

  it('a suspended centre still processes a push', async () => {
    const { orderId, paymentId, transId } = await started()
    const setStatus = async (status: 'active' | 'suspended') => {
      await db.centre.update({
        where: { id: JIH },
        data: { status, suspendedAt: status === 'suspended' ? new Date(NOW) : null },
      })
      app.get(CentreResolver, { strict: false }).invalidate('jih')
    }
    await setStatus('suspended')
    try {
      await push(paidNote(transId)).expect(200)
    } finally {
      await setStatus('active')
    }
    expect(await statusOf(paymentId)).toBe('paid')
    expect(await bookingStatus(orderId)).toBe('confirmed_paid')
  })

  it('needs no token and looks at none', async () => {
    const { paymentId, transId } = await started()
    await push(paidNote(transId)).set('Authorization', 'Bearer garbage').expect(200)
    expect(await statusOf(paymentId)).toBe('paid')
  })

  describe('logs (NFR-11, §13.7, LOG_BODY_ENABLED=true in the test env)', () => {
    it('a canary over create, a push and its refusals: no secret, no payer, no payload', async () => {
      const logger = app.get(CustomLogger, { strict: false })
      const spies = [jest.spyOn(logger, 'log'), jest.spyOn(logger, 'warn'), jest.spyOn(logger, 'error')]
      const { transId } = await started()
      const note = paidNote(transId)
      await push({ ...note, secret: 'fake-canary-wrong-secret' }).expect(403)
      await push({ ...note, merchant: 'fake-canary-merchant' }).expect(403)
      await push({ pad: 'fake-canary-bad-body' }).expect(400)
      const down = jest.spyOn(comgateFake, 'handle').mockReturnValue({ status: 500, body: { code: 1500 } })
      await push(note).expect(503)
      down.mockRestore()
      await push(note).expect(200)

      const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
      const logged = JSON.stringify(records)
      for (const canary of [
        ACCOUNT.secret,
        ACCOUNT.merchant,
        'fake-canary-wrong-secret',
        'fake-canary-merchant',
        'fake-canary-bad-body',
        note.email,
        note.full_name,
        note.payer_name,
        note.payer_acc,
        note.billing_addr_street,
        note.undocumentedFutureField,
        Buffer.from(`${ACCOUNT.merchant}:${ACCOUNT.secret}`).toString('base64'),
      ])
        expect({ canary, logged: logged.includes(canary ?? '') }).toEqual({ canary, logged: false })
      expect(logged).toContain('PAYMENT_NOTIFY_CREDENTIALS_REFUSED')
      expect(logged).toContain('PAYMENT_NOTIFY_FAILED')
      const starts = records.filter(
        (r) => r.code === 'REQUEST_START' && r.resolver === 'ComgateNotifyController#receive',
      )
      expect(starts.length).toBeGreaterThan(0)
      for (const start of starts) expect(start).not.toHaveProperty('body')
    })
  })
})
