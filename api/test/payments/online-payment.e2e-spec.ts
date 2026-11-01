import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { RemainderMethodEnum } from '../../src/booking/availability/booking-availability.enum'
import { forAmount, withTenders } from '../../src/booking/bookings/checkout.service'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import {
  BOOKING_PATH,
  BOOKINGS_PATH,
  CONFIRM_PATH,
  DEFERRED_RELEASE_PATH,
  HOLD_PATH,
  ORDERS_PATH,
  PRICE_PATH,
} from '../../src/booking/config'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  COMGATE_NOTIFY_PATH,
  MY_PAYMENTS_PATH,
  ORDER_PAY_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_INVOICE_PATH,
  PAYMENT_REFRESH_PATH,
} from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { ReconcileStep } from '../../src/payments/cron/reconcile.step'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { court, seedBookingSpec } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
const MINUTE = 60_000
const NIL = '00000000-0000-4000-8000-000000000000'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const after = (ms: number) => new Date(Date.parse(NOW) + ms)
const order = (id: string) => `/${BOOKINGS_PATH}/${ORDERS_PATH}/${id}`
const mine = (id: string) => `/${MY_PAYMENTS_PATH}/${id}`
const INVOICE = { companyName: 'Firma s.r.o.', ico: '12345678', addressLines: ['Dlouhá 1'] }

const squash = (resources: number[], time = '10:00') => ({
  activityId: ACT.squash,
  resourceIds: resources.map(court),
  startsAt: jihAt(D, time).toISOString(),
  minutes: 60,
})

interface HeldOrder {
  orderId: string
  bookings: { id: string; resource: { id: string } }[]
  holdExpiresAt: string
  price: { fingerprint: string; totalMinor: number; checkout: { remainderMethods: string[] } }
  pendingPayment: { paymentId: string; redirectUrl: string | null } | null
}

/** The hold path of an online payment (payments design §2.5, §5.3, plan P5, P9, P10). */
describe('Online payment of a held order', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const as = (identity: TestUsername) => getAuthHeader(identity)
  const server = () => app.getHttpServer()

  /** A free time of the day, so the suites never meet on a court. */
  const nextSlot = () => {
    slot += 1
    return `${String(7 + (slot % 14)).padStart(2, '0')}:00`
  }
  const holdFor = async (
    identity: TestUsername = 'test-customer',
    resources = [1 + (slot % 3)],
  ): Promise<HeldOrder> => {
    const res = await request(server())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(as(identity))
      .send(squash(resources, nextSlot()))
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return res.body as HeldOrder
  }
  const payBody = (held: { price: { fingerprint: string } }, extra: object = {}) => ({
    channel: 'all',
    addOns: [],
    expectedFingerprint: held.price.fingerprint,
    acceptTermsVersion: null,
    ...extra,
  })
  const pay = (identity: TestUsername, orderId: string, body: object) =>
    request(server())
      .post(url(`${order(orderId)}/${ORDER_PAY_PATH}`))
      .set(as(identity))
      .send(body)
  const started = async (held: HeldOrder, identity: TestUsername = 'test-customer', extra: object = {}) => {
    const res = await pay(identity, held.orderId, payBody(held, extra))
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return res.body as { paymentId: string; redirectUrl: string; holdExpiresAt: string }
  }
  const post = (path: string, identity: TestUsername = 'test-customer') =>
    request(server()).post(url(path)).set(as(identity))
  const refresh = (paymentId: string, identity: TestUsername = 'test-customer') =>
    post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`, identity)
  const cancel = (paymentId: string) => post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`)
  const paymentOf = (id: string) => onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))
  const bookingsOf = (orderId: string) =>
    onJih((tx) =>
      tx.booking.findMany({
        where: { orderId },
        select: { id: true, status: true, payLater: true, holdExpiresAt: true, originalHoldExpiresAt: true },
        orderBy: { id: 'asc' },
      }),
    )
  const transOf = async (paymentId: string) => (await paymentOf(paymentId)).providerTransactionId ?? ''
  const ledgerSum = async () =>
    Number((await onJih((tx) => tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } })))._sum.amountMinor ?? 0)
  const sweep = (now: Date) =>
    app
      .get(TenantDb)
      .run(JIH, (tx) => app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, now, 200))
  const mails = (kind: string, orderId: string) =>
    onJih((tx) =>
      tx.notificationOutbox.count({ where: { kind: kind as 'booking_expired', payload: { equals: { orderId } } } }),
    )
  /** The next refresh passes its 5 s limit. */
  const clockAt = (ms: number) => {
    freezeDate(after(ms).toISOString())
  }
  const refreshed = async (paymentId: string, atMs: number, identity: TestUsername = 'test-customer') => {
    clockAt(atMs)
    const res = await refresh(paymentId, identity).expect(200)
    return res.body as { status: string; outcome: string; documents: { number: string; kind: string }[] }
  }
  const connect = () =>
    request(server())
      .put(url(`/${PAYMENT_GATEWAY_PATH}`))
      .set(as('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  const methodsOf = async (resource: number, identity: TestUsername = 'test-customer') => {
    const res = await request(server())
      .post(url(`/${BOOKING_PATH}/${PRICE_PATH}`))
      .set(as(identity))
      .send({
        activityId: ACT.squash,
        resourceId: court(resource),
        startsAt: jihAt(D, '12:00').toISOString(),
        minutes: 60,
        addOns: [],
      })
    expect(res.status).toBe(200)
    return (res.body as HeldOrder['price']).checkout.remainderMethods
  }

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
    await connect()
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // Everything ends, and the payments stop being live, so no case leaks a limit or a hold into the next.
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

  describe('security', () => {
    it('401 without a token on every route', async () => {
      await expectSignedIn(app, 'post', url(`${order(NIL)}/${ORDER_PAY_PATH}`))
      await expectSignedIn(app, 'get', url(`/${MY_PAYMENTS_PATH}`))
      await expectSignedIn(app, 'get', url(mine(NIL)))
      await expectSignedIn(app, 'post', url(`${mine(NIL)}/${PAYMENT_REFRESH_PATH}`))
      await expectSignedIn(app, 'post', url(`${mine(NIL)}/${PAYMENT_CANCEL_PATH}`))
      await expectSignedIn(app, 'post', url(`${mine(NIL)}/${PAYMENT_INVOICE_PATH}`))
    })

    it("404 on another customer's order and payment, and from another centre", async () => {
      const held = await holdFor()
      await pay('test-customer-trusted', held.orderId, payBody(held)).expect(404)
      const { paymentId } = await started(held)
      await request(server())
        .get(url(mine(paymentId)))
        .set(as('test-customer-trusted'))
        .expect(404)
      await refresh(paymentId, 'test-customer-trusted').expect(404)
      await post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`, 'test-customer-trusted').expect(404)
      await post(`${mine(paymentId)}/${PAYMENT_INVOICE_PATH}`, 'test-customer-trusted')
        .send(INVOICE)
        .expect(404)
      await request(server())
        .get(centreUrl('sever', mine(paymentId)))
        .set(as('test-customer'))
        .expect(404)
      const list = await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}`))
        .set(as('test-customer-trusted'))
        .expect(200)
      expect((list.body as { data: { id: string }[] }).data.map(({ id }) => id)).not.toContain(paymentId)
    })

    it('whitelists the body: a client-sent amount is refused, as is an unknown channel', async () => {
      const held = await holdFor()
      const extra = await pay('test-customer', held.orderId, payBody(held, { amountMinor: 1 })).expect(400)
      expect((extra.body as { details: string[] }).details).toEqual(['property amountMinor should not exist'])
      await pay('test-customer', held.orderId, payBody(held, { remainder: 'gateway' })).expect(400)
      await pay('test-customer', held.orderId, payBody(held, { channel: 'cash' })).expect(400)
    })
  })

  describe('the whole flow', () => {
    it('offers the gateway, pays through refresh, confirms, posts zero-sum and issues one test receipt (P9)', async () => {
      const before = await ledgerSum()
      const held = await holdFor()
      expect(held.price.checkout.remainderMethods).toContain('gateway')
      expect(held.pendingPayment).toBeNull()
      const start = await started(held)
      expect(start.redirectUrl).toMatch(/^http:\/\/fake-comgate-page\.bookthesport\.test\//)

      const stored = await paymentOf(start.paymentId)
      expect(stored).toMatchObject({
        status: 'pending',
        tender: 'gateway',
        provider: 'comgate',
        channel: 'all',
        amountMinor: held.price.totalMinor,
        testMode: true,
        heldOrderId: held.orderId,
        redirectUrl: start.redirectUrl,
      })
      const created = comgateFake.requests.find((call) => call.path.endsWith('/payment.json'))
      expect(created?.body).toMatchObject({
        price: held.price.totalMinor,
        refId: start.paymentId,
        test: true,
        expirationTime: '30m',
        url_paid: `http://jih.bookthesport.test/payment/return/${start.paymentId}`,
      })
      expect((created?.body as { label: string }).label.length).toBeLessThanOrEqual(16)

      comgateFake.pay(stored.providerTransactionId ?? '')
      const paid = await refreshed(start.paymentId, 6_000)
      expect(paid).toMatchObject({ status: 'paid', outcome: 'paid' })
      expect(paid.documents).toEqual([
        expect.objectContaining({ kind: 'receipt', number: expect.stringMatching(/^TEST-/) }),
      ])

      const [booking] = await bookingsOf(held.orderId)
      expect(booking).toMatchObject({ status: 'confirmed_paid', payLater: false, holdExpiresAt: null })
      expect(await ledgerSum()).toBe(before)
      expect(await mails('booking_confirmed', held.orderId)).toBe(1)
      const events = await onJih((tx) =>
        tx.bookingEvent.findMany({
          where: { bookingId: booking?.id },
          select: { toStatus: true, actorKind: true },
          orderBy: { id: 'asc' },
        }),
      )
      expect(events.slice(1)).toEqual([
        { toStatus: 'confirmed_unpaid', actorKind: 'system' },
        { toStatus: 'confirmed_paid', actorKind: 'system' },
      ])

      // "Moje platby" and the invoice, once.
      const list = await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}`))
        .set(as('test-customer'))
        .expect(200)
      expect((list.body as { data: { id: string }[] }).data[0]?.id).toBe(start.paymentId)
      await post(`${mine(start.paymentId)}/${PAYMENT_INVOICE_PATH}`)
        .send(INVOICE)
        .expect(201)
      await post(`${mine(start.paymentId)}/${PAYMENT_INVOICE_PATH}`)
        .send(INVOICE)
        .expect(409)
    })

    it('§13.1: with `holdMinutes` 15, paying at minute 20 still confirms, because the hold grew past 35 min', async () => {
      const held = await holdFor()
      expect(Date.parse(held.holdExpiresAt)).toBe(after(15 * MINUTE).getTime())
      const start = await started(held)
      expect(Date.parse(start.holdExpiresAt)).toBe(after(35 * MINUTE).getTime())
      const [row] = await bookingsOf(held.orderId)
      expect(row?.holdExpiresAt?.getTime()).toBe(after(35 * MINUTE).getTime())
      comgateFake.pay(await transOf(start.paymentId))
      expect((await refreshed(start.paymentId, 20 * MINUTE)).status).toBe('paid')
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('confirmed_paid')
    })

    it('allocates a multi-court order per court in display order, and confirms all of it', async () => {
      const held = await holdFor('test-customer', [2, 3])
      const { paymentId } = await started(held)
      const parts = await onJih((tx) =>
        tx.paymentPart.findMany({
          where: { paymentId },
          select: { bookingId: true, amountMinor: true },
          orderBy: { id: 'asc' },
        }),
      )
      expect(parts.map((part) => part.bookingId)).toEqual(held.bookings.map((booking) => booking.id))
      expect(parts.reduce((sum, part) => sum + part.amountMinor, 0)).toBe(held.price.totalMinor)
      comgateFake.pay(await transOf(paymentId))
      await refreshed(paymentId, 6_000)
      expect((await bookingsOf(held.orderId)).map((row) => row.status)).toEqual(['confirmed_paid', 'confirmed_paid'])
    })

    it('declares a benefit remainder: the cards from the snapshot, the booking unpaid until they resolve', async () => {
      const multiSport = await onJih((tx) =>
        tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' }, select: { id: true } }),
      )
      await onJih(async (tx) => {
        await tx.benefitProvider.update({ where: { id: multiSport.id }, data: { enabled: true } })
        await tx.benefitCoverage.deleteMany({ where: { providerId: multiSport.id, activityId: ACT.squash } })
        await tx.benefitCoverage.create({
          data: { centreId: JIH, providerId: multiSport.id, activityId: ACT.squash, minutesPerCard: 30 },
        })
      })
      const held = await holdFor()
      const covered = await request(server())
        .post(url(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(as('test-customer'))
        .send({
          activityId: ACT.squash,
          resourceId: held.bookings[0]?.resource.id,
          startsAt: (await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId: held.orderId } }))).startsAt,
          minutes: 60,
          addOns: [],
          benefitCards: { providerId: multiSport.id, cards: 1 },
        })
      const { remainderMinor } = (covered.body as { benefit: { remainderMinor: number } }).benefit
      expect(remainderMinor).toBeGreaterThan(0)
      expect(remainderMinor).toBeLessThan(held.price.totalMinor)
      const { paymentId } = await started(held, 'test-customer', {
        benefitCards: { providerId: multiSport.id, cards: 1, expectedRemainderMinor: remainderMinor },
      })
      expect((await paymentOf(paymentId)).amountMinor).toBe(remainderMinor)
      comgateFake.pay(await transOf(paymentId))
      await refreshed(paymentId, 6_000)
      const [row] = await bookingsOf(held.orderId)
      expect(row).toMatchObject({ status: 'confirmed_unpaid', payLater: true })
      const uses = await onJih((tx) => tx.benefitCardUse.findMany({ where: { bookingId: row?.id } }))
      expect(uses).toEqual([expect.objectContaining({ cardsDeclared: 1, minutesPerCard: 30 })])
    })
  })

  describe('the draft and the hold while a payment is live (P5)', () => {
    it('a live payment freezes the order: release, deferred release and confirm answer 409 PAYMENT_IN_PROGRESS', async () => {
      const held = await holdFor()
      await started(held)
      const inProgress = (res: request.Response) => {
        expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
          status: 409,
          code: 'PAYMENT_IN_PROGRESS',
        })
      }
      inProgress(
        await request(server())
          .delete(url(`${order(held.orderId)}/${HOLD_PATH}`))
          .set(as('test-customer')),
      )
      inProgress(await post(`${order(held.orderId)}/${HOLD_PATH}/${DEFERRED_RELEASE_PATH}`))
      inProgress(
        await post(`${order(held.orderId)}/${CONFIRM_PATH}`).send({
          remainder: 'pay_later',
          addOns: [],
          expectedFingerprint: held.price.fingerprint,
          acceptTermsVersion: null,
        }),
      )
      inProgress(await pay('test-customer', held.orderId, payBody(held)))
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
    })

    it('a reload answers the stored draft and the payment to resume, not a new quote', async () => {
      const held = await holdFor()
      const start = await started(held)
      const same = await request(server())
        .get(url(order(held.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect((same.body as HeldOrder).pendingPayment).toEqual({
        paymentId: start.paymentId,
        redirectUrl: start.redirectUrl,
        creditDrawMinor: 0,
      })
      expect((same.body as HeldOrder).price.fingerprint).toBe(held.price.fingerprint)
      // A figure no quote would give: it can only come from the stored draft.
      await onJih(async (tx) => {
        const { checkoutSnapshot } = await tx.payment.findUniqueOrThrow({ where: { id: start.paymentId } })
        const snapshot = checkoutSnapshot as { courts: { quote: { totalMinor: number } }[] }
        for (const court of snapshot.courts) court.quote.totalMinor = 12_345
        await tx.payment.update({ where: { id: start.paymentId }, data: { checkoutSnapshot: snapshot } })
      })
      const reload = await request(server())
        .get(url(order(held.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect((reload.body as HeldOrder).price.totalMinor).toBe(12_345)
    })

    it('Review Focus 1: a hold mid-deferred-release, then /pay, keeps the longer expiry for good', async () => {
      const held = await holdFor()
      await post(`${order(held.orderId)}/${HOLD_PATH}/${DEFERRED_RELEASE_PATH}`).expect(204)
      expect((await bookingsOf(held.orderId))[0]?.originalHoldExpiresAt).not.toBeNull()
      const start = await started(held)
      const expected = after(35 * MINUTE).getTime()
      expect(Date.parse(start.holdExpiresAt)).toBe(expected)
      const [row] = await bookingsOf(held.orderId)
      expect(row?.originalHoldExpiresAt).toBeNull()
      expect(row?.holdExpiresAt?.getTime()).toBe(expected)
      // A later read cannot shorten it, and past its time it ends as a timeout, not as "left".
      await request(server())
        .get(url(order(held.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect((await bookingsOf(held.orderId))[0]?.holdExpiresAt?.getTime()).toBe(expected)
      await cancel(start.paymentId).expect(200)
      await sweep(after(36 * MINUTE))
      const events = await onJih((tx) =>
        tx.bookingEvent.findMany({ where: { bookingId: row?.id, toStatus: 'expired' }, select: { kind: true } }),
      )
      expect(events).toEqual([{ kind: 'status_changed' }])
    })

    it('cancel shortens the hold to at most 10 minutes, and another attempt can start', async () => {
      const held = await holdFor()
      const start = await started(held)
      const res = await cancel(start.paymentId).expect(200)
      expect(res.body).toMatchObject({ status: 'cancelled', outcome: 'cancelled' })
      expect((await bookingsOf(held.orderId))[0]?.holdExpiresAt?.getTime()).toBe(after(10 * MINUTE).getTime())
      const again = await started(held)
      expect(again.paymentId).not.toBe(start.paymentId)
      expect(Date.parse(again.holdExpiresAt)).toBe(after(35 * MINUTE).getTime())
    })

    it('a cancelled-at-the-gateway answer on refresh shortens it too, and a repeat changes nothing', async () => {
      const held = await holdFor()
      const start = await started(held)
      comgateFake.cancelByPayer(await transOf(start.paymentId))
      expect((await refreshed(start.paymentId, 60_000)).status).toBe('cancelled')
      expect((await bookingsOf(held.orderId))[0]?.holdExpiresAt?.getTime()).toBe(after(11 * MINUTE).getTime())
      expect((await refreshed(start.paymentId, 2 * MINUTE)).status).toBe('cancelled')
      expect((await bookingsOf(held.orderId))[0]?.holdExpiresAt?.getTime()).toBe(after(11 * MINUTE).getTime())
    })

    describe('the attempt ends while the gateway is answering', () => {
      const reconcile = (ms: number) => app.get(ReconcileStep, { strict: false }).run(JIH, after(ms))
      /** A /pay in flight, the transaction already created at the gateway, its answer held back. */
      const payingSlowly = async (held: HeldOrder) => {
        const hold = comgateFake.holdNextCreateAnswer()
        const answer = pay('test-customer', held.orderId, payBody(held)).then((res) => res)
        await hold.reached
        const { id } = await onJih((tx) =>
          tx.payment.findFirstOrThrow({ where: { heldOrderId: held.orderId, status: 'created' } }),
        )
        const fake = [...comgateFake.payments.values()].find((payment) => payment.refId === id)
        if (!fake) throw new Error('The fake has the transaction.')
        return { hold, answer, paymentId: id, fake }
      }
      const ENDED = {
        statusCode: 409,
        code: 'PAYMENT_ATTEMPT_ENDED',
        message: 'This payment was cancelled in the meantime. Start it again if you still want to pay.',
      }

      it('a cancel from another tab: no page is handed out and the transaction is cancelled at the gateway', async () => {
        const held = await holdFor()
        const { hold, answer, paymentId, fake } = await payingSlowly(held)
        const cancelled = await cancel(paymentId)
        hold.release()
        const res = await answer
        expect(cancelled.body).toMatchObject({ status: 'cancelled', redirectUrl: null })
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: ENDED })
        expect(fake.status).toBe('CANCELLED')
        expect(await paymentOf(paymentId)).toMatchObject({
          status: 'cancelled',
          providerTransactionId: null,
          redirectUrl: null,
        })
        // Another attempt can start, on the same hold.
        await started(held)
      })

      it('reconcile gave up on it: the same', async () => {
        const held = await holdFor()
        const { hold, answer, paymentId, fake } = await payingSlowly(held)
        await reconcile(6 * MINUTE)
        hold.release()
        const res = await answer
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: ENDED })
        expect(fake.status).toBe('CANCELLED')
        expect((await paymentOf(paymentId)).status).toBe('failed')
      })

      it('the cancel there fails too: the id stays, a push finds the payment, and reconcile asks until it is over', async () => {
        const logged = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
        const held = await holdFor()
        const { hold, answer, paymentId, fake } = await payingSlowly(held)
        await cancel(paymentId)
        // A rotated secret: the gateway turns the cancel away.
        comgateFake.setAccount(ACCOUNT.merchant, 'rotated-secret')
        hold.release()
        expect((await answer).status).toBe(409)
        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        expect(fake.status).toBe('PENDING')
        expect(await paymentOf(paymentId)).toMatchObject({
          status: 'cancelled',
          providerTransactionId: fake.transId,
          redirectUrl: null,
        })
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'PAYMENT_ABANDON_NOT_CANCELLED', paymentId }),
        )
        await reconcile(3 * MINUTE)
        expect((await paymentOf(paymentId)).status).toBe('cancelled')
        // Whatever becomes of it at the gateway, the money has its record: paid, with no page, it still applies.
        comgateFake.pay(fake.transId)
        await reconcile(6 * MINUTE)
        expect((await paymentOf(paymentId)).status).toBe('paid')
      })

      it('reconcile stops asking after the first hour, and never asks about an ordinary cancelled payment', async () => {
        const held = await holdFor()
        const start = await started(held)
        await cancel(start.paymentId).expect(200)
        const asked = comgateFake.requests.length
        await reconcile(3 * MINUTE)
        expect(comgateFake.requests).toHaveLength(asked)
        const { hold, answer, paymentId } = await payingSlowly(await holdFor())
        await cancel(paymentId)
        comgateFake.setAccount(ACCOUNT.merchant, 'rotated-secret')
        hold.release()
        await answer
        comgateFake.setAccount(ACCOUNT.merchant, ACCOUNT.secret)
        const before = comgateFake.requests.length
        await reconcile(61 * MINUTE)
        expect(comgateFake.requests).toHaveLength(before)
      })
    })

    it('at most 3 attempts per order; the fourth answers 409 PAYMENT_ATTEMPTS_EXCEEDED', async () => {
      const held = await holdFor()
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const { paymentId } = await started(held)
        await cancel(paymentId).expect(200)
      }
      const fourth = await pay('test-customer', held.orderId, payBody(held)).expect(409)
      expect((fourth.body as { code: string }).code).toBe('PAYMENT_ATTEMPTS_EXCEEDED')
    })

    it('a gateway create failure answers 502, marks the attempt failed and keeps the hold', async () => {
      const held = await holdFor()
      comgateFake.failNextCreate()
      const res = await pay('test-customer', held.orderId, payBody(held)).expect(502)
      expect((res.body as { code: string }).code).toBe('GATEWAY_UNAVAILABLE')
      const attempt = await onJih((tx) => tx.payment.findFirstOrThrow({ where: { heldOrderId: held.orderId } }))
      expect(attempt.status).toBe('failed')
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
      await started(held)
    })
  })

  describe('the sweep (P5, Review Focus 2)', () => {
    it('leaves a stale hold with a live payment, answers a short batch and sends no mail; after `cancelled` it ends it', async () => {
      const held = await holdFor()
      const start = await started(held)
      await onJih((tx) => tx.payment.update({ where: { id: start.paymentId }, data: { createdAt: new Date(NOW) } }))
      const past = after(40 * MINUTE)
      expect(await sweep(past)).toBe(0)
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
      expect(await mails('booking_expired', held.orderId)).toBe(0)
      await onJih((tx) => tx.payment.update({ where: { id: start.paymentId }, data: { status: 'cancelled' } }))
      expect(await sweep(past)).toBe(1)
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('expired')
      expect(await mails('booking_expired', held.orderId)).toBe(1)
    })

    it("a payment older than reconcile's 8 days no longer protects the hold", async () => {
      const held = await holdFor()
      const start = await started(held)
      const past = after(9 * 24 * 60 * MINUTE)
      await onJih((tx) => tx.payment.update({ where: { id: start.paymentId }, data: { createdAt: new Date(NOW) } }))
      expect(await sweep(past)).toBe(1)
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('expired')
    })
  })

  describe('late money', () => {
    const expectReturned = async (paymentId: string, amountMinor: number, orderId: string) => {
      const payment = await paymentOf(paymentId)
      expect(payment.status).toBe('paid')
      const refunds = await onJih((tx) => tx.refund.findMany({ where: { paymentId } }))
      expect(refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)).toBe(amountMinor)
      for (const refund of refunds)
        expect(refund).toMatchObject({
          reason: 'payment_too_late',
          target: 'original_method',
          tender: 'gateway',
          status: 'pending',
          actorKind: 'system',
          staffId: null,
        })
      // The same transaction as the receipt, so the receipt's mail decides on it (T7's `receiptMailWanted`).
      const documents = await onJih((tx) => tx.billingDocument.findMany({ where: { paymentId, kind: 'receipt' } }))
      expect(documents).toHaveLength(1)
      expect((await bookingsOf(orderId)).some((row) => row.status.startsWith('confirmed'))).toBe(false)
      expect(await mails('booking_confirmed', orderId)).toBe(0)
    }

    it('a hold another customer ended by the clock: nothing is revived, the whole amount goes back', async () => {
      const before = await ledgerSum()
      const held = await holdFor()
      const start = await started(held)
      const [row] = await onJih((tx) => tx.booking.findMany({ where: { orderId: held.orderId } }))
      clockAt(36 * MINUTE)
      const taker = await request(server())
        .post(url(`/${BOOKINGS_PATH}`))
        .set(as('test-customer-trusted'))
        .send({
          activityId: ACT.squash,
          resourceIds: [row?.resourceId],
          startsAt: row?.startsAt.toISOString(),
          minutes: 60,
        })
      expect(taker.status).toBe(201)
      comgateFake.pay(await transOf(start.paymentId))
      const paid = await refreshed(start.paymentId, 37 * MINUTE)
      expect(paid.outcome).toBe('returned')
      await expectReturned(start.paymentId, held.price.totalMinor, held.orderId)
      expect(await ledgerSum()).toBe(before)
      const mine_ = await request(server())
        .get(url(mine(start.paymentId)))
        .set(as('test-customer'))
        .expect(200)
      expect((mine_.body as { refunds: unknown[] }).refunds).toEqual([
        {
          amountMinor: held.price.totalMinor,
          target: 'original_method',
          status: 'pending',
          tender: 'gateway',
          reason: 'payment_too_late',
        },
      ])
    })

    it('after the customer cancelled and the sweep ended it: paid late at the gateway, refunded with no booking', async () => {
      const held = await holdFor()
      const start = await started(held)
      await cancel(start.paymentId).expect(200)
      await sweep(after(11 * MINUTE))
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('expired')
      comgateFake.payLate(await transOf(start.paymentId))
      expect((await refreshed(start.paymentId, 12 * MINUTE)).outcome).toBe('returned')
      await expectReturned(start.paymentId, held.price.totalMinor, held.orderId)
    })

    describe('a cancelled attempt paid after the draft has changed', () => {
      /** The draft with a racket, as a checkout that ticked it sends: its own quote's fingerprint and the add-on. */
      const withRacket = async (held: HeldOrder) => {
        const [booking] = held.bookings
        if (!booking) throw new Error('A hold has its booking.')
        const { startsAt } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: booking.id } }))
        const addOn = { addOnId: CATALOGUE_IDS.addOns.squashRacket, quantity: 1 }
        const priced = await request(server())
          .post(url(`/${BOOKING_PATH}/${PRICE_PATH}`))
          .set(as('test-customer'))
          .send({
            activityId: ACT.squash,
            resourceId: booking.resource.id,
            startsAt: startsAt.toISOString(),
            minutes: 60,
            addOns: [addOn],
          })
          .expect(200)
        return {
          expectedFingerprint: (priced.body as { fingerprint: string }).fingerprint,
          addOns: [{ bookingId: booking.id, ...addOn }],
        }
      }
      const push = (transId: string) => {
        const fake = comgateFake.payments.get(transId)
        if (!fake) throw new Error('The fake has the transaction.')
        return request(server())
          .post(url(`/${COMGATE_NOTIFY_PATH}`))
          .send(comgateFake.notificationOf(fake))
      }

      it('goes back whole through the notification, and the newer attempt still confirms the booking', async () => {
        const held = await holdFor()
        // Attempt A, with an add-on, cancelled; then attempt B on the plain draft: other lines, another total.
        const a = await started(held, 'test-customer', await withRacket(held))
        await cancel(a.paymentId).expect(200)
        const b = await started(held)
        const paidA = await paymentOf(a.paymentId)
        expect(paidA.amountMinor).not.toBe((await paymentOf(b.paymentId)).amountMinor)
        const transA = await transOf(a.paymentId)
        comgateFake.payLate(transA)
        expect((await push(transA)).status).toBe(200)
        await expectReturned(a.paymentId, paidA.amountMinor, held.orderId)
        expect(await ledgerSum()).toBe(0)
        // Late money has no invoice.
        const invoice = await post(`${mine(a.paymentId)}/${PAYMENT_INVOICE_PATH}`).send(INVOICE)
        expect({ status: invoice.status, code: invoice.body.code }).toEqual({
          status: 409,
          code: 'INVOICE_NOT_AVAILABLE',
        })
        // A replay changes nothing, and the hold B protects is still there.
        expect((await push(transA)).status).toBe(200)
        expect(await onJih((tx) => tx.refund.count({ where: { paymentId: a.paymentId } }))).toBe(1)
        expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
        const transB = await transOf(b.paymentId)
        comgateFake.pay(transB)
        expect((await push(transB)).status).toBe(200)
        expect((await paymentOf(b.paymentId)).status).toBe('paid')
        expect((await bookingsOf(held.orderId))[0]?.status).toBe('confirmed_paid')
        expect(await onJih((tx) => tx.refund.count({ where: { paymentId: b.paymentId } }))).toBe(0)
        expect(await ledgerSum()).toBe(0)
      })

      it('with the same total it is the same draft to the customer, and confirms', async () => {
        const held = await holdFor()
        const a = await started(held)
        await cancel(a.paymentId).expect(200)
        const transA = await transOf(a.paymentId)
        comgateFake.payLate(transA)
        expect((await push(transA)).status).toBe(200)
        expect((await paymentOf(a.paymentId)).status).toBe('paid')
        expect((await bookingsOf(held.orderId))[0]?.status).toBe('confirmed_paid')
      })
    })

    describe('a live payment outlasting the court it holds', () => {
      const endOf = async (orderId: string) =>
        onJih(async (tx) => (await tx.booking.findFirstOrThrow({ where: { orderId } })).endsAt.getTime())

      it('paid after the time is over: nothing is confirmed, and it goes back whole', async () => {
        const held = await holdFor()
        const start = await started(held)
        comgateFake.pay(await transOf(start.paymentId))
        await refreshed(start.paymentId, (await endOf(held.orderId)) + MINUTE - Date.parse(NOW))
        await expectReturned(start.paymentId, (await paymentOf(start.paymentId)).amountMinor, held.orderId)
      })

      it('paid while it is being played: it stands', async () => {
        const held = await holdFor()
        const start = await started(held)
        comgateFake.pay(await transOf(start.paymentId))
        await refreshed(start.paymentId, (await endOf(held.orderId)) - MINUTE - Date.parse(NOW))
        expect((await bookingsOf(held.orderId))[0]?.status).toBe('confirmed_paid')
      })
    })

    it('a stored `held` past its time is honoured: nobody took the court', async () => {
      const held = await holdFor()
      const start = await started(held)
      comgateFake.pay(await transOf(start.paymentId))
      const paid = await refreshed(start.paymentId, 50 * MINUTE)
      expect(paid.outcome).toBe('paid')
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('confirmed_paid')
    })

    it('one of two courts expired: all of it goes back, per court, and the other hold is shortened', async () => {
      const held = await holdFor('test-customer', [2, 3])
      const start = await started(held)
      await onJih((tx) => tx.booking.update({ where: { id: held.bookings[0]?.id }, data: { status: 'expired' } }))
      comgateFake.pay(await transOf(start.paymentId))
      await refreshed(start.paymentId, 6_000)
      await expectReturned(start.paymentId, held.price.totalMinor, held.orderId)
      expect(await onJih((tx) => tx.refund.count({ where: { paymentId: start.paymentId } }))).toBe(2)
      const other = (await bookingsOf(held.orderId)).find((row) => row.status === 'held')
      expect(other?.holdExpiresAt?.getTime()).toBeLessThanOrEqual(after(6_000 + 10 * MINUTE).getTime())
    })
  })

  describe('a status answer that does not fit', () => {
    it.each([
      ['amount', { amountMinor: 1 }],
      ['test', { testMode: false }],
    ])('mismatch on %s: nothing is applied, and an error is logged', async (_field, change) => {
      const held = await holdFor()
      const start = await started(held)
      const original = await paymentOf(start.paymentId)
      comgateFake.pay(original.providerTransactionId ?? '')
      await onJih((tx) => tx.payment.update({ where: { id: start.paymentId }, data: change }))
      const capture = jest.spyOn(CustomLogger.prototype, 'errorWithCapture').mockImplementation(() => undefined)
      const res = await refreshed(start.paymentId, 6_000)
      expect(res.status).toBe('pending')
      expect(capture).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'PAYMENT_MISMATCH', paymentId: start.paymentId }),
      )
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
      expect(await onJih((tx) => tx.ledgerTransaction.count({ where: { payment: { id: start.paymentId } } }))).toBe(0)
    })

    it('refresh runs at most once per 5 s per payment, else answers the stored state', async () => {
      const held = await holdFor()
      const start = await started(held)
      comgateFake.pay(await transOf(start.paymentId))
      clockAt(2_000)
      expect(((await refresh(start.paymentId).expect(200)).body as { status: string }).status).toBe('pending')
      expect((await refreshed(start.paymentId, 6_000)).status).toBe('paid')
    })

    it('a gateway that does not answer a refresh leaves the stored state', async () => {
      const held = await holdFor()
      const start = await started(held)
      await onJih((tx) =>
        tx.payment.update({ where: { id: start.paymentId }, data: { providerTransactionId: 'UNKNOWN-TRANS' } }),
      )
      expect((await refreshed(start.paymentId, 6_000)).status).toBe('pending')
    })
  })

  describe('when the gateway is not offered', () => {
    const refused = async (held: HeldOrder, identity: TestUsername = 'test-customer') => {
      const res = await pay(identity, held.orderId, payBody(held)).expect(409)
      expect((res.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
    }

    it('company gate: incomplete company', async () => {
      const held = await holdFor()
      await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        expect(await methodsOf(4)).not.toContain('gateway')
        await refused(held)
      } finally {
        await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: '87654321' } }))
      }
    })

    it('the method is off for the activity', async () => {
      const held = await holdFor()
      await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { paymentMethods: ['credit'] } }))
      try {
        expect(await methodsOf(4)).not.toContain('gateway')
        await refused(held)
      } finally {
        await onJih((tx) =>
          tx.activity.update({
            where: { id: ACT.squash },
            data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
          }),
        )
      }
    })

    it('below the currency minimum (1 CZK)', async () => {
      const options = {
        remainderMethods: [RemainderMethodEnum.GATEWAY],
        payLaterReason: null,
        benefitOffers: [],
        credit: null,
        gatewayMinimumMinor: 100,
        passOffers: [],
        voucherAccepted: false,
      }
      expect(forAmount(options, 99).remainderMethods).toEqual([])
      expect(forAmount(options, 100).remainderMethods).toEqual([RemainderMethodEnum.GATEWAY])
      // A card remainder goes the same way.
      expect(withTenders(options, 99, { cards: true, tender: false, discount: false }).remainderMethods).toEqual([])
      // The route still offers it at an ordinary price.
      expect(await methodsOf(4)).toContain('gateway')
    })

    it('no e-mail and no phone on the profile', async () => {
      const held = await holdFor()
      const { emailNormalized, phoneE164 } = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: PEOPLE_IDS.jihCustomer } }),
      )
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihCustomer },
          data: { emailNormalized: null, phoneE164: null },
        }),
      )
      try {
        expect(await methodsOf(4)).not.toContain('gateway')
        await refused(held)
      } finally {
        await onJih((tx) =>
          tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihCustomer }, data: { emailNormalized, phoneE164 } }),
        )
      }
    })

    it('a centre with no account, as `sever`', async () => {
      const held = await holdFor()
      expect(
        await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.paymentGatewayAccount.count({ where: { centreId: CENTRE_IDS.sever } }),
        ),
      ).toBe(0)
      await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      try {
        expect(await methodsOf(4)).not.toContain('gateway')
        await refused(held)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: null } }))
      }
    })

    it('a customer blocked by staff is refused (ADR-0064)', async () => {
      const held = await holdFor()
      const staff = await onJih((tx) =>
        tx.staffMember.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } }),
      )
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihCustomer },
          data: { blockedAt: new Date(NOW), blockReason: 'x', blockedByStaffId: staff.id },
        }),
      )
      try {
        const res = await pay('test-customer', held.orderId, payBody(held)).expect(409)
        expect((res.body as { code: string }).code).toBe('BOOKING_BLOCKED')
      } finally {
        await onJih((tx) =>
          tx.customerProfile.update({
            where: { id: PEOPLE_IDS.jihCustomer },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      }
    })

    it('a different price than shown answers 409 PRICE_CHANGED before anything is written', async () => {
      const held = await holdFor()
      const res = await pay('test-customer', held.orderId, payBody({ price: { fingerprint: '0'.repeat(64) } })).expect(
        409,
      )
      expect((res.body as { code: string }).code).toBe('PRICE_CHANGED')
      expect(await onJih((tx) => tx.payment.count({ where: { heldOrderId: held.orderId } }))).toBe(0)
    })
  })
})
