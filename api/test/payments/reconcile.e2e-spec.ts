import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { BOOKINGS_PATH, ORDERS_PATH } from '../../src/booking/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { ORDER_PAY_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { ComgateIpsCheckTask } from '../../src/payments/cron/comgate-ips-check.task'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { PaymentsWorkTask } from '../../src/payments/cron/payments-work.task'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { court, seedBookingSpec } from '../utils/my-bookings.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS

/** The payments worker's first step, on the real gateway path (payments design §5.5), and the daily IP check (§5.2). */
describe('Reconciling payments', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let accountId: string
  let severAccountId: string
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const worker = () => app.get(PaymentsWorkTask, { strict: false })
  const at = (ms: number) => new Date(Date.parse(NOW) + ms)
  const paymentOf = (id: string) => onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))

  /** A real start through the api: a held order, on the fake, pending. */
  const started = async () => {
    slot += 1
    const held = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({
        activityId: CATALOGUE_IDS.activities.squash,
        resourceIds: [court(1 + (slot % 5))],
        startsAt: jihAt(D, `${String(7 + (slot % 14)).padStart(2, '0')}:00`).toISOString(),
        minutes: 60,
      })
    expect(held.status).toBe(201)
    const body = held.body as { orderId: string; price: { fingerprint: string } }
    const res = await request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${body.orderId}/${ORDER_PAY_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ channel: 'all', addOns: [], expectedFingerprint: body.price.fingerprint, acceptTermsVersion: null })
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return { paymentId: (res.body as { paymentId: string }).paymentId, orderId: body.orderId }
  }

  /** A row with no gateway behind it, of a set age, for the cases where `sync` is only counted. */
  const planted = (ages: { created: number; asked: number; status?: 'pending' | 'created' }, centreId: string = JIH) =>
    inCentre(db, centreId, (tx) =>
      tx.payment.create({
        data: {
          centreId,
          customerProfileId: centreId === JIH ? PEOPLE_IDS.jihCustomer : PEOPLE_IDS.severBlocked,
          tender: 'gateway',
          provider: 'comgate',
          channel: 'all',
          status: ages.status ?? 'pending',
          amountMinor: 10_000,
          currency: 'CZK',
          testMode: true,
          gatewayAccountId: centreId === JIH ? accountId : severAccountId,
          providerTransactionId: randomUUID(),
          redirectUrl: 'http://fake-comgate-page.bookthesport.test/pay/planted',
          createdAt: at(0 - ages.created),
          updatedAt: at(0 - ages.asked),
        },
      }),
    )
  /** `sync` counted and not run; what it was asked about, in order. */
  const countedSync = () => {
    const asked: string[] = []
    jest.spyOn(PaymentConfirmer.prototype, 'sync').mockImplementation((_centre, paymentId) => {
      asked.push(paymentId)
      return Promise.resolve('processed')
    })
    return asked
  }
  const clearLive = () =>
    db.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })

  beforeAll(async () => {
    app = await createTestApp({ imports: [PaymentsCronModule] })
    db = await seedTestCentres(app)
    await seedBookingSpec(db)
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
    await request(app.getHttpServer())
      .put(url(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    ;({ id: accountId } = await onJih((tx) => tx.paymentGatewayAccount.findFirstOrThrow({ where: { centreId: JIH } })))
    ;({ id: severAccountId } = await inCentre(db, SEVER, (tx) =>
      tx.paymentGatewayAccount.create({
        data: {
          centreId: SEVER,
          provider: 'comgate',
          merchantId: 'sever-merchant',
          secretCiphertext: Buffer.from('not-a-secret'),
          keyRef: 'sever-key',
        },
      }),
    ))
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await clearLive()
    await db.booking.updateMany({
      where: { status: { notIn: ['cancelled', 'expired'] } },
      data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
    })
    await db.centre.updateMany({ where: { id: JIH }, data: { status: 'active', suspendedAt: null } })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('a lost push', () => {
    it('reconcile asks and confirms: paid, the booking confirmed, its receipt rendered in the same run', async () => {
      const { paymentId, orderId } = await started()
      comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      expect((await paymentOf(paymentId)).status).toBe('paid')
      const [booking] = await onJih((tx) => tx.booking.findMany({ where: { orderId } }))
      expect(booking?.status).toBe('confirmed_paid')
      const documents = await onJih((tx) => tx.billingDocument.findMany({ where: { paymentId } }))
      expect(documents).toEqual([
        expect.objectContaining({ kind: 'receipt', renderedAt: expect.any(Date) as Date, testMode: true }),
      ])
    })

    it('a second run changes nothing: one ledger transaction, one document', async () => {
      const { paymentId } = await started()
      comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      const before = await onJih((tx) => tx.ledgerTransaction.count())
      freezeDate(at(6 * MINUTE).toISOString())
      await worker().run(at(6 * MINUTE))
      expect(await onJih((tx) => tx.ledgerTransaction.count())).toBe(before)
      expect(await onJih((tx) => tx.billingDocument.count({ where: { paymentId } }))).toBe(1)
    })

    it('a payment cancelled at the gateway ends cancelled, and its hold is shortened', async () => {
      const { paymentId, orderId } = await started()
      comgateFake.cancelByPayer((await paymentOf(paymentId)).providerTransactionId ?? '')
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      expect((await paymentOf(paymentId)).status).toBe('cancelled')
      const [booking] = await onJih((tx) => tx.booking.findMany({ where: { orderId } }))
      expect(booking?.holdExpiresAt?.getTime()).toBeLessThanOrEqual(at(13 * MINUTE).getTime())
    })

    it('still pending at the gateway: nothing changes, and the next ask waits its band', async () => {
      const { paymentId } = await started()
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      expect((await paymentOf(paymentId)).status).toBe('pending')
      expect((await paymentOf(paymentId)).updatedAt).toEqual(at(3 * MINUTE))
    })

    it('a figure that differs applies nothing and logs PAYMENT_MISMATCH', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation()
      const { paymentId } = await started()
      await onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { amountMinor: 1 } }))
      comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      expect((await paymentOf(paymentId)).status).toBe('pending')
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PAYMENT_MISMATCH', paymentId }))
    })
  })

  describe('`created`', () => {
    it('older than 5 minutes is failed; younger stays', async () => {
      const old = await planted({ created: 5 * MINUTE, asked: 5 * MINUTE, status: 'created' })
      const young = await planted({ created: 4 * MINUTE, asked: 4 * MINUTE, status: 'created' })
      countedSync()
      await worker().run(at(0))
      expect((await paymentOf(old.id)).status).toBe('failed')
      expect((await paymentOf(young.id)).status).toBe('created')
    })
  })

  describe('backoff bands (§5.5)', () => {
    it.each([
      ['under 2 minutes old', { created: 119_000, asked: 119_000 }, false],
      ['first hour, asked just now', { created: 30 * MINUTE, asked: MINUTE }, false],
      ['first hour, asked 2 minutes ago', { created: 30 * MINUTE, asked: 2 * MINUTE }, true],
      ['after the first hour, asked 30 minutes ago', { created: 2 * HOUR, asked: 30 * MINUTE }, false],
      ['after the first hour, asked an hour ago', { created: 2 * HOUR, asked: HOUR }, true],
      ['on the eighth day', { created: 8 * DAY - HOUR, asked: HOUR }, true],
      ['past 8 days', { created: 8 * DAY + HOUR, asked: HOUR }, false],
    ])('%s', async (_name, ages, expected) => {
      const { id } = await planted(ages)
      const asked = countedSync()
      await worker().run(at(0))
      expect(asked).toEqual(expected ? [id] : [])
    })

    it('the same ask is not repeated in the same band', async () => {
      const { id } = await planted({ created: 3 * MINUTE, asked: 3 * MINUTE })
      const asked = countedSync()
      await worker().run(at(0))
      freezeDate(at(MINUTE).toISOString())
      await worker().run(at(MINUTE))
      expect(asked).toEqual([id])
      freezeDate(at(2 * MINUTE).toISOString())
      await worker().run(at(2 * MINUTE))
      expect(asked).toEqual([id, id])
    })

    it('past 8 days: an error log a day, no more asks, and it says which payment', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation()
      const { id } = await planted({ created: 8 * DAY + HOUR, asked: DAY })
      const asked = countedSync()
      await worker().run(at(0))
      await worker().run(at(MINUTE))
      const gaveUp = () =>
        error.mock.calls.filter(([entry]) => (entry as { code: string }).code === 'PAYMENT_RECONCILE_GAVE_UP')
      expect(gaveUp()).toEqual([[expect.objectContaining({ code: 'PAYMENT_RECONCILE_GAVE_UP', paymentId: id })]])
      await worker().run(at(DAY))
      expect(gaveUp()).toHaveLength(2)
      expect(asked).toEqual([])
    })

    it('at most 100 per centre per run, oldest first', async () => {
      const ids: string[] = []
      for (let index = 0; index < 102; index += 1)
        ids.push((await planted({ created: 5 * HOUR - index * MINUTE, asked: 2 * HOUR })).id)
      const asked = countedSync()
      await worker().run(at(0))
      expect(asked).toEqual(ids.slice(0, 100))
    })
  })

  describe('per centre', () => {
    it('a suspended centre reconciles', async () => {
      const { paymentId } = await started()
      await db.centre.update({ where: { id: JIH }, data: { status: 'suspended', suspendedAt: new Date(NOW) } })
      comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
      freezeDate(at(3 * MINUTE).toISOString())
      await worker().run(at(3 * MINUTE))
      expect((await paymentOf(paymentId)).status).toBe('paid')
    })

    it('a centre that fails is logged by id and skipped, the next still runs, and the run rejects', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'error').mockImplementation()
      const warn = jest.spyOn(CustomLogger.prototype, 'warn').mockImplementation()
      const failing = await planted({ created: 3 * MINUTE, asked: 3 * MINUTE })
      const other = await planted({ created: 3 * MINUTE, asked: 3 * MINUTE })
      const onSever = await planted({ created: 3 * MINUTE, asked: 3 * MINUTE }, SEVER)
      const asked: string[] = []
      jest.spyOn(PaymentConfirmer.prototype, 'sync').mockImplementation((_centre, paymentId) => {
        asked.push(paymentId)
        return paymentId === failing.id
          ? Promise.reject(new Error('Comgate status failed.'))
          : Promise.resolve('processed')
      })
      await expect(worker().run(at(0))).rejects.toThrow('Payments work failed in 1 centre(s).')
      expect(asked).toEqual(expect.arrayContaining([failing.id, other.id, onSever.id]))
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PAYMENT_RECONCILE_FAILED', centreId: JIH, paymentId: failing.id }),
      )
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PAYMENTS_WORK_CENTRE_FAILED', centreId: JIH }),
      )
    })
  })

  describe('the daily IP check (§5.2)', () => {
    const task = () => app.get(ComgateIpsCheckTask, { strict: false })
    /** `test/config/.env.test`'s `COMGATE_NOTIFY_IPS`. */
    const CONFIGURED = ['127.0.0.1/32', '::1/128', '198.51.100.0/24']

    it('a differing list logs COMGATE_NOTIFY_IPS_CHANGED and changes nothing', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation()
      comgateFake.publishedIps = ['89.185.236.55/32', '93.185.101.155/32']
      await expect(task().run()).resolves.toBeUndefined()
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'COMGATE_NOTIFY_IPS_CHANGED',
          published: ['89.185.236.55/32', '93.185.101.155/32'],
        }),
      )
      expect(process.env.COMGATE_NOTIFY_IPS).toBe(CONFIGURED.join(','))
    })

    it('the same list in another order logs no error', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation()
      comgateFake.publishedIps = [...CONFIGURED].reverse()
      await task().run()
      expect(error).not.toHaveBeenCalled()
    })

    it('an unusable answer rejects instead of reporting a changed list', async () => {
      const error = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation()
      comgateFake.publishedIps = ['<html>maintenance</html>']
      await expect(task().run()).rejects.toThrow('published-ips')
      expect(error).not.toHaveBeenCalled()
    })
  })
})
