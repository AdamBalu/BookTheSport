import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CHECK_IN_PATH } from '../../src/booking/config'
import {
  ME_PATH,
  MY_DEBT_PAYMENTS_PATH,
  MY_PAYMENTS_PATH,
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  RECEPTION_PAYMENTS_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger, postFixtureDebt } from '../utils/ledger.utils'
import { bookingSpecApp, bookViaApi, court, squashAt } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
/** After every booking of D, so what was booked for D is past due. */
const AFTER_D = '2026-11-13T09:00:00.000Z'
const NIL = '00000000-0000-4000-8000-000000000000'
const JANA = 'test-customer-trusted'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ORDER_PAYMENTS = (orderId: string) => `/${ME_PATH}/orders/${orderId}/payments`
const DEBT_PAYMENTS = `/${ME_PATH}/${MY_DEBT_PAYMENTS_PATH}`
const mine = (id: string) => `/${MY_PAYMENTS_PATH}/${id}`

/** Paying later online (payments design §2.12, §13.13) and BEN-2 (§7.2, plan P8). */
describe('Paying later online', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const server = () => app.getHttpServer()
  const post = (path: string, identity: TestUsername = JANA) =>
    request(server()).post(url(path)).set(getAuthHeader(identity))

  /** A pay-later booking of the customer, on a time no other case uses. */
  const booked = async (identity: TestUsername = JANA, date = D) => {
    slot += 1
    const body = squashAt(1 + (slot % 5), date, `${String(7 + (slot % 14)).padStart(2, '0')}:00`)
    const bookingId = await bookViaApi(app, identity, body)
    const { orderId } = await onJih((tx) =>
      tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderId: true } }),
    )
    return { bookingId, orderId }
  }
  const payOrder = (orderId: string, identity: TestUsername = JANA) =>
    post(ORDER_PAYMENTS(orderId), identity).send({ channel: 'all' })
  const payDebts = (identity: TestUsername = JANA) => post(DEBT_PAYMENTS, identity).send({ channel: 'all' })
  const startedId = (res: request.Response): string => {
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return (res.body as { paymentId: string }).paymentId
  }
  const expectRefused = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({ status, code })
  }
  const paymentOf = (id: string) =>
    onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id }, include: { parts: { orderBy: { id: 'asc' } } } }))
  /** The gateway says paid, and the return page asks. */
  const paidOnGateway = async (paymentId: string, atIso: string) => {
    comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
    freezeDate(new Date(Date.parse(atIso) + 6_000).toISOString())
    const res = await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`).expect(200)
    return res.body as { status: string; outcome: string; documents: { number: string }[]; items: unknown[] }
  }
  const ledgerSum = async () =>
    Number((await onJih((tx) => tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } })))._sum.amountMinor ?? 0)
  const owed = (profileId: string, atIso: string) =>
    onJih((tx) => app.get<Settlement>(SETTLEMENT).owedPastDue(tx, profileId, new Date(atIso)))
  const outstanding = (bookingId: string) =>
    onJih(async (tx) => (await app.get<Settlement>(SETTLEMENT).outstandingByBooking(tx, [bookingId])).get(bookingId))
  const priceOf = async (bookingId: string) =>
    (
      await onJih((tx) =>
        tx.orderDuePart.findFirstOrThrow({ where: { order: { bookings: { some: { id: bookingId } } } } }),
      )
    ).amountMinor
  /** The desk takes it all, in cash, while the online payment is in flight. */
  const takenAtDesk = async (bookingId: string) => {
    const part = await onJih((tx) =>
      tx.orderDuePart.findFirstOrThrow({ where: { order: { bookings: { some: { id: bookingId } } } } }),
    )
    await post(`/${RECEPTION_PAYMENTS_PATH}`, 'test-reception')
      .send({
        clientRequestId: randomUUID(),
        items: [{ duePartId: part.id, bookingId, amountMinor: part.amountMinor }],
        tenders: [{ tender: 'card_terminal', amountMinor: part.amountMinor }],
      })
      .expect(201)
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
    await request(server())
      .put(url(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
  })

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // Everything ends, so no debt, live payment or court leaks into the next case.
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      const open = await tx.booking.findMany({ where: { status: { notIn: ['cancelled', 'expired'] } } })
      await tx.booking.updateMany({
        where: { id: { in: open.map(({ id }) => id) } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      await tx.customerProfile.updateMany({
        where: { id: PEOPLE_IDS.jihTrusted },
        data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
      })
      await clearCentreLedger(tx, JIH)
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('401 without a token on both routes', async () => {
      await expectSignedIn(app, 'post', url(ORDER_PAYMENTS(NIL)))
      await expectSignedIn(app, 'post', url(DEBT_PAYMENTS))
    })

    it("a court's detail states what paying it charges: all that its order owes", async () => {
      const first = await bookViaApi(app, JANA, { ...squashAt(1, D, '21:00'), resourceIds: [court(1), court(2)] })
      const { orderId } = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: first }, select: { orderId: true } }),
      )
      const detail = await request(server())
        .get(url(`/${ME_PATH}/bookings/${first}`))
        .set(getAuthHeader(JANA))
        .expect(200)
      const { payment, orderPayableMinor } = detail.body as {
        payment: { outstandingMinor: number }
        orderPayableMinor: number
      }
      expect(orderPayableMinor).toBe(2 * payment.outstandingMinor)
      const paid = await paymentOf(startedId(await payOrder(orderId)))
      expect(paid.amountMinor).toBe(orderPayableMinor)
    })

    it("404 on another customer's order", async () => {
      const { orderId } = await booked()
      expectRefused(await payOrder(orderId, 'test-customer'), 404, 'NOT_FOUND')
      expectRefused(await payOrder(NIL), 404, 'NOT_FOUND')
    })

    it("a live payment's gateway page is its payer's alone: another customer reads nothing of it", async () => {
      const { orderId } = await booked()
      const started = await payOrder(orderId)
      const paymentId = startedId(started)
      const { redirectUrl } = started.body as { redirectUrl: string }

      const own = await request(server())
        .get(url(mine(paymentId)))
        .set(getAuthHeader(JANA))
        .expect(200)
      expect((own.body as { redirectUrl: string | null }).redirectUrl).toBe(redirectUrl)

      const read = await request(server())
        .get(url(mine(paymentId)))
        .set(getAuthHeader('test-customer'))
      const refreshed = await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`, 'test-customer')
      for (const foreign of [read, refreshed]) {
        expect(foreign.status).toBe(404)
        expect(JSON.stringify(foreign.body)).not.toContain(redirectUrl)
      }
      const list = await request(server())
        .get(url(`/${MY_PAYMENTS_PATH}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
      expect(JSON.stringify(list.body)).not.toContain(redirectUrl)
    })

    it('whitelists the body: a client-sent amount is refused, and the channel is required', async () => {
      const { orderId } = await booked()
      const extra = await post(ORDER_PAYMENTS(orderId)).send({ channel: 'all', amountMinor: 1 }).expect(400)
      expect((extra.body as { details: string[] }).details).toEqual(['property amountMinor should not exist'])
      const debtExtra = await post(DEBT_PAYMENTS).send({ channel: 'all', amountMinor: 1 }).expect(400)
      expect((debtExtra.body as { details: string[] }).details).toEqual(['property amountMinor should not exist'])
      await post(DEBT_PAYMENTS).send({}).expect(400)
      await post(DEBT_PAYMENTS).send({ channel: 'cash' }).expect(400)
    })

    it('a staff block refuses paying an order, and no debt: clearing what is owed is no sale (Credit plan)', async () => {
      const { orderId } = await booked()
      await onJih(async (tx) => {
        const { id: blockedByStaffId } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
        await tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihTrusted },
          data: { blockedAt: new Date(NOW), blockReason: 'Testing.', blockedByStaffId },
        })
      })
      expectRefused(await payOrder(orderId), 409, 'BOOKING_BLOCKED')
      // Past the block: with nothing past due, the route says so.
      expectRefused(await payDebts(), 409, 'NOTHING_DUE')
    })
  })

  describe('[POST] /me/orders/:orderId/payments', () => {
    it("pays the order's outstanding, with a test receipt, the booking paid and the ledger at zero", async () => {
      const before = await ledgerSum()
      const { bookingId, orderId } = await booked()
      const price = await priceOf(bookingId)
      const res = await payOrder(orderId)
      const paymentId = startedId(res)
      expect((res.body as { holdExpiresAt: unknown }).holdExpiresAt).toBeNull()
      const payment = await paymentOf(paymentId)
      expect(payment).toMatchObject({ status: 'pending', amountMinor: price, tender: 'gateway', heldOrderId: null })
      expect(payment.parts).toEqual([expect.objectContaining({ orderId, bookingId, amountMinor: price })])
      const answer = await paidOnGateway(paymentId, NOW)
      expect(answer).toMatchObject({ status: 'paid', outcome: 'paid', tender: 'gateway' })
      expect(answer.items).toEqual([
        {
          purpose: 'charge',
          activityName: expect.any(String) as string,
          resourceName: expect.any(String) as string,
          bookingStatus: 'confirmed_paid',
        },
      ])
      expect(answer.documents).toEqual([expect.objectContaining({ number: expect.stringMatching(/^TEST-/) as string })])
      const { status } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
      expect(status).toBe('confirmed_paid')
      expect(await outstanding(bookingId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
    })

    it('answers 409 NOTHING_DUE on a settled order and a held one', async () => {
      const { bookingId, orderId } = await booked()
      await takenAtDesk(bookingId)
      expectRefused(await payOrder(orderId), 409, 'NOTHING_DUE')
      slot += 1
      const held = await request(server())
        .post(url('/bookings'))
        .set(getAuthHeader(JANA))
        .send(squashAt(6, D, '20:00'))
      expect(held.status).toBe(201)
      expectRefused(await payOrder((held.body as { orderId: string }).orderId), 409, 'NOTHING_DUE')
    })

    it('refuses when the activity does not offer the gateway, and when nothing is connected', async () => {
      const { orderId } = await booked()
      const squash = CATALOGUE_IDS.activities.squash
      const methods = await onJih((tx) => tx.activity.findUniqueOrThrow({ where: { id: squash } }))
      await onJih((tx) => tx.activity.update({ where: { id: squash }, data: { paymentMethods: ['credit'] } }))
      expectRefused(await payOrder(orderId), 409, 'PAYMENT_METHOD_UNAVAILABLE')
      await onJih((tx) =>
        tx.activity.update({ where: { id: squash }, data: { paymentMethods: methods.paymentMethods } }),
      )
      const accounts = await onJih((tx) => tx.paymentGatewayAccount.findMany({ where: { archivedAt: null } }))
      await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      expectRefused(await payOrder(orderId), 409, 'PAYMENT_METHOD_UNAVAILABLE')
      await onJih((tx) =>
        tx.paymentGatewayAccount.updateMany({
          where: { id: { in: accounts.map(({ id }) => id) } },
          data: { archivedAt: null },
        }),
      )
    })

    it('a gateway that fails ends the attempt with 502, and the next one may start', async () => {
      const { orderId } = await booked()
      comgateFake.failNextCreate()
      expectRefused(await payOrder(orderId), 502, 'GATEWAY_UNAVAILABLE')
      startedId(await payOrder(orderId))
    })
  })

  describe('going back to the gateway (redirectUrl)', () => {
    it('answers while the payment is in flight, and null once it has ended, paid or cancelled', async () => {
      const paying = await booked()
      const paidId = startedId(await payOrder(paying.orderId))
      const paidAnswer = await paidOnGateway(paidId, NOW)
      expect(paidAnswer.outcome).toBe('paid')
      expect((paidAnswer as unknown as { redirectUrl: string | null }).redirectUrl).toBeNull()

      const leaving = await booked()
      const started = await payOrder(leaving.orderId)
      const cancelledId = startedId(started)
      const live = await request(server())
        .get(url(mine(cancelledId)))
        .set(getAuthHeader(JANA))
        .expect(200)
      expect((live.body as { redirectUrl: string | null }).redirectUrl).toBe(
        (started.body as { redirectUrl: string }).redirectUrl,
      )
      const cancelled = await post(`${mine(cancelledId)}/${PAYMENT_CANCEL_PATH}`).expect(200)
      expect(cancelled.body).toMatchObject({ outcome: 'cancelled', redirectUrl: null })
    })
  })

  describe('[POST] /me/debts/payments', () => {
    it('settles a debt across orders, each by its own rows, and clears owedPastDue', async () => {
      const before = await ledgerSum()
      const first = await booked()
      const second = await booked()
      const firstPrice = await priceOf(first.bookingId)
      const secondPrice = await priceOf(second.bookingId)
      freezeDate(AFTER_D)
      expect(await owed(PEOPLE_IDS.jihTrusted, AFTER_D)).toBe(firstPrice + secondPrice)
      const paymentId = startedId(await payDebts())
      const payment = await paymentOf(paymentId)
      expect(payment.amountMinor).toBe(firstPrice + secondPrice)
      expect(payment.parts.map(({ bookingId, amountMinor }) => ({ bookingId, amountMinor })).sort(byBooking)).toEqual(
        [
          { bookingId: first.bookingId, amountMinor: firstPrice },
          { bookingId: second.bookingId, amountMinor: secondPrice },
        ].sort(byBooking),
      )
      await paidOnGateway(paymentId, AFTER_D)
      expect(await owed(PEOPLE_IDS.jihTrusted, AFTER_D)).toBe(0)
      expect(await outstanding(first.bookingId)).toBe(0)
      expect(await outstanding(second.bookingId)).toBe(0)
      expect(await ledgerSum()).toBe(before)
    })

    it('answers 409 NOTHING_DUE with no debt, and for what is not yet due', async () => {
      await booked()
      expectRefused(await payDebts(), 409, 'NOTHING_DUE')
    })

    it('refuses a debt below the gateway minimum: that is for the desk', async () => {
      const { orderId } = await booked()
      await onJih(async (tx) => {
        const fee = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId,
            seq: 9,
            purpose: 'fee',
            amountMinor: 50,
            dueAt: new Date('2026-11-09T09:00:00.000Z'),
          },
        })
        await postFixtureDebt(tx, { id: fee.id, orderId, amountMinor: 50 })
      })
      expectRefused(await payDebts(), 409, 'PAYMENT_METHOD_UNAVAILABLE')
    })

    it('a debt paid at the desk meanwhile: the surplus goes back from that share, the other stays settled (§13.13)', async () => {
      const before = await ledgerSum()
      const atDesk = await booked()
      const online = await booked()
      const deskPrice = await priceOf(atDesk.bookingId)
      const onlinePrice = await priceOf(online.bookingId)
      freezeDate(AFTER_D)
      const paymentId = startedId(await payDebts())
      await takenAtDesk(atDesk.bookingId)
      await paidOnGateway(paymentId, AFTER_D)
      const refunds = await onJih((tx) => tx.refund.findMany({ where: { paymentId } }))
      expect(refunds).toEqual([
        expect.objectContaining({
          reason: 'surplus',
          status: 'pending',
          tender: 'gateway',
          target: 'original_method',
          actorKind: 'system',
          orderId: atDesk.orderId,
          bookingId: atDesk.bookingId,
          amountMinor: deskPrice,
        }),
      ])
      expect(await owed(PEOPLE_IDS.jihTrusted, AFTER_D)).toBe(0)
      expect(await outstanding(atDesk.bookingId)).toBe(0)
      expect(await outstanding(online.bookingId)).toBe(0)
      const settled = await onJih((tx) =>
        app.get<Settlement>(SETTLEMENT).settledByBooking(tx, [atDesk.bookingId, online.bookingId]),
      )
      expect(settled.get(atDesk.bookingId)).toBe(deskPrice)
      expect(settled.get(online.bookingId)).toBe(onlinePrice)
      expect(await ledgerSum()).toBe(before)
    })

    it('the whole debt paid at the desk meanwhile: all of it goes back, as an answer and not an error', async () => {
      const { bookingId } = await booked()
      const price = await priceOf(bookingId)
      freezeDate(AFTER_D)
      const paymentId = startedId(await payDebts())
      await takenAtDesk(bookingId)
      // Paid at the gateway, and all of it on its way back: the page reads returned, with the refund's line.
      expect(await paidOnGateway(paymentId, AFTER_D)).toMatchObject({
        status: 'paid',
        outcome: 'returned',
        invoiceAllowed: false,
        refunds: [{ amountMinor: price, target: 'original_method', status: 'pending', reason: 'surplus' }],
      })
      const refunds = await onJih((tx) => tx.refund.findMany({ where: { paymentId } }))
      expect(refunds.map(({ reason, amountMinor }) => ({ reason, amountMinor }))).toEqual([
        { reason: 'surplus', amountMinor: price },
      ])
      expect((await paymentOf(paymentId)).status).toBe('paid')
    })

    it('a surplus refund that failed: that money stayed, so it reads paid again', async () => {
      const { bookingId } = await booked()
      freezeDate(AFTER_D)
      const paymentId = startedId(await payDebts())
      await takenAtDesk(bookingId)
      await paidOnGateway(paymentId, AFTER_D)
      await onJih((tx) => tx.refund.updateMany({ where: { paymentId }, data: { status: 'failed' } }))
      const read = await request(server())
        .get(url(mine(paymentId)))
        .set(getAuthHeader(JANA))
        .expect(200)
      expect(read.body).toMatchObject({ outcome: 'paid', invoiceAllowed: true })
    })

    it('no surplus and no refund when nothing changed while the payment was in flight', async () => {
      const { bookingId } = await booked()
      freezeDate(AFTER_D)
      const paymentId = startedId(await payDebts())
      await paidOnGateway(paymentId, AFTER_D)
      expect(await onJih((tx) => tx.refund.count({ where: { paymentId } }))).toBe(0)
      expect(await outstanding(bookingId)).toBe(0)
    })
  })

  describe('at most one live payment per profile (§2.12)', () => {
    it('both routes share the check; a cancelled payment frees it', async () => {
      const first = await booked()
      const second = await booked()
      const paymentId = startedId(await payOrder(first.orderId))
      const refused = await payOrder(second.orderId)
      expectRefused(refused, 409, 'PAYMENT_IN_PROGRESS')
      expect((refused.body as { details: string[] }).details).toEqual([paymentId])
      freezeDate(AFTER_D)
      expectRefused(await payDebts(), 409, 'PAYMENT_IN_PROGRESS')
      freezeDate(NOW)
      await post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`).expect(200)
      startedId(await payOrder(second.orderId))
    })

    it('two starts at once: one wins, the other answers 409', async () => {
      const { orderId } = await booked()
      const answers = await Promise.all([payOrder(orderId), payOrder(orderId)])
      expect(answers.map((res) => res.status).sort()).toEqual([201, 409])
      expect(await onJih((tx) => tx.payment.count({ where: { status: { in: ['created', 'pending'] } } }))).toBe(1)
    })

    it('a live payment of a held order does not count: it pays another thing, under its own rule', async () => {
      const { orderId } = await booked()
      const held = await request(server())
        .post(url('/bookings'))
        .set(getAuthHeader(JANA))
        .send({ ...squashAt(6, D, '21:00'), resourceIds: [court(6)] })
      expect(held.status).toBe(201)
      const body = held.body as { orderId: string; price: { fingerprint: string } }
      await post(`/${PAY_ORDERS_PATH}/${body.orderId}/${ORDER_PAY_PATH}`)
        .send({ channel: 'all', addOns: [], expectedFingerprint: body.price.fingerprint, acceptTermsVersion: null })
        .expect(201)
      startedId(await payOrder(orderId))
    })

    it("a payment older than reconcile's 8 days no longer counts", async () => {
      const first = await booked()
      const second = await booked()
      const paymentId = startedId(await payOrder(first.orderId))
      await onJih((tx) =>
        tx.payment.update({ where: { id: paymentId }, data: { createdAt: new Date('2026-11-01T08:00:00.000Z') } }),
      )
      startedId(await payOrder(second.orderId))
    })
  })

  describe('BEN-2: benefit cards and money already paid (§2.12, plan P8)', () => {
    let multiSport: string

    const cardedHold = async (time: string) => {
      const held = await request(server())
        .post(url('/bookings'))
        .set(getAuthHeader(JANA))
        .send(squashAt(5, D, time))
      expect(held.status).toBe(201)
      const body = held.body as { orderId: string; bookings: { id: string }[]; price: { fingerprint: string } }
      const priced = await request(server())
        .post(url('/booking/price'))
        .set(getAuthHeader(JANA))
        .send({
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: court(5),
          startsAt: jihAt(D, time).toISOString(),
          minutes: 60,
          addOns: [],
          benefitCards: { providerId: multiSport, cards: 1 },
        })
      expect(priced.status).toBe(200)
      const { remainderMinor } = (priced.body as { benefit: { remainderMinor: number } }).benefit
      const started = await post(`/${PAY_ORDERS_PATH}/${body.orderId}/${ORDER_PAY_PATH}`).send({
        channel: 'all',
        addOns: [],
        expectedFingerprint: body.price.fingerprint,
        acceptTermsVersion: null,
        benefitCards: { providerId: multiSport, cards: 1, expectedRemainderMinor: remainderMinor },
      })
      const paymentId = startedId(started)
      await paidOnGateway(paymentId, NOW)
      return { bookingId: body.bookings[0]?.id ?? '', orderId: body.orderId, remainderMinor }
    }

    beforeAll(async () => {
      multiSport = await onJih(async (tx) => {
        const provider = await tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' } })
        await tx.benefitProvider.update({ where: { id: provider.id }, data: { enabled: true } })
        await tx.benefitCoverage.deleteMany({
          where: { providerId: provider.id, activityId: CATALOGUE_IDS.activities.squash },
        })
        await tx.benefitCoverage.create({
          data: {
            centreId: JIH,
            providerId: provider.id,
            activityId: CATALOGUE_IDS.activities.squash,
            minutesPerCard: 30,
          },
        })
        return provider.id
      })
    })

    it('a paid remainder caps the coverage: an extra card at the desk covers nothing and nothing is refunded', async () => {
      const { bookingId, remainderMinor } = await cardedHold('11:00')
      const total = await priceOf(bookingId)
      freezeDate(jihAt(D, '10:50').toISOString())
      const checkIn = await post(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`, 'test-reception').send({
        expectedVersion: (await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))).version,
        via: 'manual',
        siblings: [],
        benefitCards: [{ bookingId, providerId: multiSport, cardsUsed: 2 }],
      })
      expect({ status: checkIn.status, body: checkIn.status < 300 ? null : (checkIn.body as object) }).toEqual({
        status: 200,
        body: null,
      })
      const use = await onJih((tx) => tx.benefitCardUse.findFirstOrThrow({ where: { bookingId } }))
      expect(use).toMatchObject({ cardsUsed: 2, coveredMinor: total - remainderMinor })
      expect(await onJih((tx) => tx.refund.count({ where: { bookingId } }))).toBe(0)
      expect(await outstanding(bookingId)).toBe(0)
    })

    it('the order route leaves a charge with unresolved cards to the desk', async () => {
      const { orderId } = await cardedHold('12:00')
      expectRefused(await payOrder(orderId), 409, 'NOTHING_DUE')
    })
  })
})

const byBooking = (a: { bookingId: string | null }, b: { bookingId: string | null }) =>
  (a.bookingId ?? '').localeCompare(b.bookingId ?? '')
