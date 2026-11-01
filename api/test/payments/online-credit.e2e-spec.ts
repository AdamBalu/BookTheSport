import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { coverageOf } from '../../src/benefit-cards/coverage/card-coverage'
import { RemainderMethodEnum } from '../../src/booking/availability/booking-availability.enum'
import { forAmount, settles, withTenders } from '../../src/booking/bookings/checkout.service'
import { BOOKING_COVERAGE_SELECT, coverageCourtOf } from '../../src/booking/bookings/coverage-courts'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
import { BOOKING_PATH, BOOKINGS_PATH, CONFIRM_PATH, ORDERS_PATH, PRICE_PATH } from '../../src/booking/config'
import { ACTIVITIES_PATH, CATALOGUE_TAG } from '../../src/catalogue/config'
import { DocumentService } from '../../src/documents/document.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  CREDIT_PAYOUTS_PATH,
  DEBTS_CREDIT_SPEND_PATH,
  ME_PATH,
  MY_PAYMENTS_PATH,
  ORDER_CREDIT_SPEND_PATH,
  ORDER_PAY_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  RECEPTION_CUSTOMERS_PATH,
  RECEPTION_PAYMENTS_PATH,
  WALLET_PATH,
} from '../../src/payments/config'
import { BillingDocumentsRenderStep } from '../../src/payments/documents/billing-documents-render.step'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { creditBalance, outstandingRows, settledByBooking } from '../../src/sales/ledger/balances'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt } from '../utils/ledger.utils'
import { bookingSpecApp, court } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const CUSTOMER = PEOPLE_IDS.jihCustomer
const LIMITED = PEOPLE_IDS.jihLimited
const NO_PAY_LATER = PEOPLE_IDS.jihWatch
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const DEPOSIT = 100_000
const after = (ms: number) => new Date(Date.parse(NOW) + ms)
const order = (id: string) => `/${BOOKINGS_PATH}/${ORDERS_PATH}/${id}`
const mine = (id: string) => `/${MY_PAYMENTS_PATH}/${id}`
const debts = `/${ME_PATH}/${DEBTS_CREDIT_SPEND_PATH}`
const orderSpend = (id: string) => `/${ME_PATH}/${ORDER_CREDIT_SPEND_PATH.replace(':orderId', id)}`

interface Credit {
  balanceMinor: number
  spendableMinor: number
  depositMinor: number | null
  drawMinor: number
  remainderMethodsWithoutCredit: string[]
}

interface Checkout {
  remainderMethods: string[]
  credit: Credit | null
}

interface HeldOrder {
  orderId: string
  bookings: { id: string; resource: { id: string } }[]
  price: {
    fingerprint: string
    totalMinor: number
    courts: { totalMinor: number }[]
    checkout: Checkout
  }
  pendingPayment: { paymentId: string; redirectUrl: string | null; creditDrawMinor: number } | null
}

const squash = (resources: number[], time: string) => ({
  activityId: ACT.squash,
  resourceIds: resources.map(court),
  startsAt: jihAt(D, time).toISOString(),
  minutes: 60,
})

/** Credit on a booking, a fee and a debt, online (credit design §2.4, §2.5, §2.6, CRD-2, BKG-7, BKG-13). */
describe('Online credit', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let slot = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const as = (identity: TestUsername) => getAuthHeader(identity)
  const server = () => app.getHttpServer()
  const post = (path: string, identity: TestUsername = 'test-customer') =>
    request(server()).post(url(path)).set(as(identity))

  /** Exactly this much on the account, whatever earlier cases left. */
  const setCredit = (profileId: string, amountMinor: number) =>
    onJih(async (tx) => {
      const current = await creditBalance(tx, profileId)
      await plantCredit(tx, profileId, amountMinor - current, new Date(NOW))
    })
  const balanceOf = (profileId: string = CUSTOMER) => onJih((tx) => creditBalance(tx, profileId))
  const detail = async (bookingId: string, identity: TestUsername = 'test-customer') => {
    const res = await request(app.getHttpServer())
      .get(url(`/me/bookings/${bookingId}`))
      .set(getAuthHeader(identity))
      .expect(200)
    return res.body as { orderCreditDrawMinor: number }
  }
  const wallet = async (identity: TestUsername = 'test-customer') => {
    const res = await request(server())
      .get(url(`/${WALLET_PATH}`))
      .set(as(identity))
      .expect(200)
    return res.body as { balanceMinor: number; availableMinor: number; depositMinor: number | null }
  }
  const nextSlot = () => {
    slot += 1
    return `${String(7 + (slot % 14)).padStart(2, '0')}:00`
  }
  const holdFor = async (
    identity: TestUsername = 'test-customer',
    resources = [1 + (slot % 5)],
  ): Promise<HeldOrder> => {
    const res = await post(`/${BOOKINGS_PATH}`, identity).send(squash(resources, nextSlot()))
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return res.body as HeldOrder
  }
  const reread = async (held: HeldOrder, identity: TestUsername = 'test-customer') => {
    const res = await request(server())
      .get(url(order(held.orderId)))
      .set(as(identity))
      .expect(200)
    return res.body as HeldOrder
  }
  const choices = (held: HeldOrder, extra: object = {}) => ({
    addOns: [],
    expectedFingerprint: held.price.fingerprint,
    acceptTermsVersion: null,
    ...extra,
  })
  const confirm = (held: HeldOrder, remainder: string, extra: object = {}, identity: TestUsername = 'test-customer') =>
    post(`${order(held.orderId)}/${CONFIRM_PATH}`, identity).send(choices(held, { remainder, ...extra }))
  const pay = (held: HeldOrder, extra: object = {}, identity: TestUsername = 'test-customer') =>
    post(`${order(held.orderId)}/${ORDER_PAY_PATH}`, identity).send(choices(held, { channel: 'all', ...extra }))
  const started = async (held: HeldOrder, extra: object = {}, identity: TestUsername = 'test-customer') => {
    const res = await pay(held, extra, identity)
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return (res.body as { paymentId: string }).paymentId
  }
  const paymentOf = (id: string) => onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id } }))
  const creditPaymentsOf = (orderId: string) =>
    onJih((tx) =>
      tx.payment.findMany({
        where: { tender: 'credit', parts: { some: { orderId } } },
        include: { parts: { orderBy: { id: 'asc' } }, documents: true },
      }),
    )
  const bookingsOf = (orderId: string) =>
    onJih((tx) =>
      tx.booking.findMany({
        where: { orderId },
        select: { id: true, status: true, payLater: true, holdExpiresAt: true },
        orderBy: { resource: { sortOrder: 'asc' } },
      }),
    )
  const mails = (orderId: string) =>
    onJih((tx) =>
      tx.notificationOutbox.count({ where: { kind: 'booking_confirmed', payload: { equals: { orderId } } } }),
    )
  const ledgerSum = async () =>
    Number((await onJih((tx) => tx.ledgerEntry.aggregate({ _sum: { amountMinor: true } })))._sum.amountMinor ?? 0)
  const paid = async (paymentId: string, atMs = 6_000) => {
    comgateFake.pay((await paymentOf(paymentId)).providerTransactionId ?? '')
    freezeDate(after(atMs).toISOString())
    const res = await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`).expect(200)
    return res.body as { status: string; outcome: string }
  }
  const sweep = (now: Date) =>
    app
      .get(TenantDb)
      .run(JIH, (tx) => app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, now, 200))

  /** Two late cancels of this customer inside the rule's period, and the rule with `DEPOSIT`. */
  const limitRuleOn = (profileId: string) =>
    onJih(async (tx) => {
      for (const hour of [8, 9]) {
        const { id: orderId } = await tx.order.create({
          data: { centreId: JIH, customerProfileId: profileId, currency: 'CZK' },
          select: { id: true },
        })
        const { id: policyId } = await tx.cancellationPolicy.findFirstOrThrow({
          where: { archivedAt: null },
          select: { id: true },
        })
        const { id: bookingId } = await tx.booking.create({
          data: {
            centreId: JIH,
            resourceId: court(6),
            activityId: ACT.squash,
            orderId,
            bookerProfileId: profileId,
            cancellationPolicyId: policyId,
            status: 'cancelled',
            source: 'online',
            startsAt: new Date(Date.UTC(2026, 10, 1, hour)),
            endsAt: new Date(Date.UTC(2026, 10, 1, hour + 1)),
            qrToken: randomUUID(),
          },
          select: { id: true },
        })
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId,
            kind: 'status_changed',
            actorKind: 'customer',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            limitStrike: true,
          },
        })
      }
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: DEPOSIT },
      })
    })
  const limitRuleOff = () =>
    onJih(async (tx) => {
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 },
      })
      await tx.bookingEvent.updateMany({ where: { centreId: JIH, limitStrike: true }, data: { limitStrike: false } })
    })

  /** A fee nobody paid, of this customer's, past due by `daysAgo`, on its own booking's order. */
  const unpaidOrder = async (identity: TestUsername = 'test-customer') => {
    const held = await holdFor(identity)
    await confirm(held, 'pay_later', {}, identity).expect(200)
    return held.orderId
  }
  const feeOn = async (orderId: string, amountMinor: number, daysAgo: number) => {
    const [booking] = await bookingsOf(orderId)
    return onJih(async (tx) => {
      const part = await tx.orderDuePart.create({
        data: { centreId: JIH, orderId, seq: 2, purpose: 'fee', amountMinor, dueAt: after(-daysAgo * DAY) },
      })
      await postFixtureDebt(tx, part, booking?.id ?? null)
      return { orderId, duePartId: part.id, bookingId: booking?.id ?? null }
    })
  }
  const plantFee = async (amountMinor: number, daysAgo: number) => feeOn(await unpaidOrder(), amountMinor, daysAgo)
  const trusted = (profileId: string, trustedPayLater: boolean) =>
    onJih((tx) => tx.customerProfile.update({ where: { id: profileId }, data: { trustedPayLater } }))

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
      .set(as('test-centre-admin'))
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
    // Everything ends and everything owed is written off, so no case leaks a hold, a limit or a debt into the next.
    await onJih(async (tx) => {
      await tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } })
      await tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null, originalHoldExpiresAt: null },
      })
      for (const profileId of [CUSTOMER, LIMITED, NO_PAY_LATER])
        for (const row of await outstandingRows(tx, { profileId }))
          await postFixtureDebt(
            tx,
            { id: row.duePartId, orderId: row.orderId, amountMinor: 0 - row.outstandingMinor },
            row.bookingId,
          )
    })
    await limitRuleOff()
    for (const profileId of [CUSTOMER, LIMITED, NO_PAY_LATER]) await setCredit(profileId, 0)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('401 without a token on both spends', async () => {
      await expectSignedIn(app, 'post', url(debts))
      await expectSignedIn(app, 'post', url(orderSpend(randomUUID())))
    })

    it("404 on another customer's order, and from another centre", async () => {
      await setCredit(CUSTOMER, 100_000)
      const held = await holdFor()
      await confirm(held, 'pay_later').expect(200)
      await post(orderSpend(held.orderId), 'test-customer-trusted').send({ expectedMinor: 100 }).expect(404)
      await request(server())
        .post(centreUrl('sever', orderSpend(held.orderId)))
        .set(as('test-customer'))
        .send({ expectedMinor: 100 })
        .expect(404)
      expect(await creditPaymentsOf(held.orderId)).toEqual([])
    })

    it('whitelists the bodies: a client amount is refused, and the figure must be a whole positive number', async () => {
      const amount = await post(debts).send({ expectedMinor: 100, amountMinor: 100 }).expect(400)
      expect(amount.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: ['property amountMinor should not exist'],
      })
      const held = await holdFor()
      const nested = await pay(held, { credit: { expectedMinor: 100, amountMinor: 100 } }).expect(400)
      expect(nested.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: ['credit.property amountMinor should not exist'],
      })
      await pay(held, { credit: { expectedMinor: 0 } }).expect(400)
      await post(orderSpend(held.orderId)).send({ expectedMinor: 1.5 }).expect(400)
      await post(debts).send({}).expect(400)
    })

    it('logs no name or e-mail on any of the paths', async () => {
      const lines: string[] = []
      const logger = app.get(CustomLogger)
      for (const level of ['log', 'warn', 'error', 'errorWithCapture'] as const)
        jest.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
          lines.push(JSON.stringify(args))
        })
      await setCredit(CUSTOMER, 1_000_000)
      const held = await holdFor()
      await confirm(held, 'credit', { credit: { expectedMinor: held.price.totalMinor } }).expect(200)
      const profile = await onJih((tx) =>
        tx.customerProfile.findUniqueOrThrow({
          where: { id: CUSTOMER },
          select: { emailNormalized: true, people: { select: { firstName: true, lastName: true } } },
        }),
      )
      const canaries = [
        profile.emailNormalized ?? 'no-email',
        ...profile.people.flatMap((person) => [person.firstName, person.lastName]),
      ]
      for (const line of lines) for (const canary of canaries) expect(line).not.toContain(canary)
    })
  })

  describe('the offer on the price', () => {
    const priceBody = () => ({
      activityId: ACT.squash,
      resourceId: court(4),
      startsAt: jihAt(D, '12:00').toISOString(),
      minutes: 60,
      addOns: [],
    })
    const checkoutOf = async () => {
      const res = await request(server())
        .post(url(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(as('test-customer'))
        .send(priceBody())
        .expect(200)
      return res.body as { totalMinor: number; checkout: Checkout }
    }

    it('is null with no balance', async () => {
      expect((await checkoutOf()).checkout.credit).toBeNull()
    })

    it('covering everything: `credit` joins the methods, the gateway leaves them and comes back with the tile off', async () => {
      await setCredit(CUSTOMER, 1_000_000)
      const { totalMinor, checkout } = await checkoutOf()
      expect(checkout.credit).toEqual({
        balanceMinor: 1_000_000,
        spendableMinor: 1_000_000,
        depositMinor: null,
        drawMinor: totalMinor,
        remainderMethodsWithoutCredit: ['pay_later', 'gateway'],
      })
      expect(checkout.remainderMethods).toEqual(['credit', 'pay_later'])
    })

    it('covering part: the methods stay beneath, and `credit` is not one', async () => {
      await setCredit(CUSTOMER, 10_000)
      const { checkout } = await checkoutOf()
      expect(checkout.credit).toMatchObject({ drawMinor: 10_000 })
      expect(checkout.remainderMethods).toEqual(['pay_later', 'gateway'])
    })

    it('the gateway minimum removes `gateway` while the rest is below it, and the route agrees', async () => {
      const { totalMinor } = await checkoutOf()
      await setCredit(CUSTOMER, totalMinor - 50)
      const { checkout } = await checkoutOf()
      expect(checkout.remainderMethods).toEqual(['pay_later'])
      expect(checkout.credit?.remainderMethodsWithoutCredit).toEqual(['pay_later', 'gateway'])
      const held = await holdFor()
      const refused = await pay(held, { credit: { expectedMinor: held.price.totalMinor - 50 } }).expect(409)
      expect((refused.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      // The tile off pays the whole by card and reserves nothing.
      const paymentId = await started(held)
      expect(await paymentOf(paymentId)).toMatchObject({ amountMinor: totalMinor, creditReservedMinor: 0 })
    })

    it('applies the same rule purely, including the 0.10 EUR minimum', () => {
      const options = {
        remainderMethods: [RemainderMethodEnum.GATEWAY],
        payLaterReason: null,
        benefitOffers: [],
        gatewayMinimumMinor: 10,
        passOffers: [],
        voucherAccepted: false,
        credit: {
          balanceMinor: 500,
          spendableMinor: 500,
          depositMinor: null,
          drawMinor: 0,
          remainderMethodsWithoutCredit: [RemainderMethodEnum.GATEWAY],
        },
      }
      expect(forAmount(options, 500).remainderMethods).toEqual([RemainderMethodEnum.CREDIT])
      expect(forAmount(options, 509).remainderMethods).toEqual([])
      expect(forAmount(options, 510).remainderMethods).toEqual([RemainderMethodEnum.GATEWAY])
      expect(forAmount(options, 510).credit?.drawMinor).toBe(500)
      for (const applied of [
        { cards: true, tender: false, discount: false },
        { cards: false, tender: true, discount: false },
        { cards: false, tender: false, discount: true },
      ])
        expect(withTenders(options, 0, applied).credit?.drawMinor).toBe(0)
      expect(withTenders(options, 0, { cards: false, tender: true, discount: false }).credit).toMatchObject({
        remainderMethodsWithoutCredit: [RemainderMethodEnum.NONE],
      })
      expect(settles(options, RemainderMethodEnum.GATEWAY, 9, 501)).toBe(false)
      expect(settles(options, RemainderMethodEnum.GATEWAY, 10, 500)).toBe(true)
      expect(settles(options, RemainderMethodEnum.CREDIT, 0, 0)).toBe(false)
      expect(settles(options, RemainderMethodEnum.CREDIT, 1, 500)).toBe(false)
      expect(settles(options, RemainderMethodEnum.CREDIT, 0, 500)).toBe(true)
      expect(settles(options, RemainderMethodEnum.PAY_LATER, 10, 500)).toBe(false)
    })

    it('an activity without `credit` and an incomplete company offer none, and a draw then answers CREDIT_CHANGED', async () => {
      await setCredit(CUSTOMER, 1_000_000)
      const held = await holdFor()
      await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { paymentMethods: ['gateway'] } }))
      try {
        expect((await checkoutOf()).checkout.credit).toBeNull()
        const res = await confirm(held, 'credit', { credit: { expectedMinor: held.price.totalMinor } }).expect(409)
        expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
      } finally {
        await onJih((tx) =>
          tx.activity.update({
            where: { id: ACT.squash },
            data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
          }),
        )
      }
      await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        expect((await checkoutOf()).checkout.credit).toBeNull()
      } finally {
        await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: '87654321' } }))
      }
      expect((await checkoutOf()).checkout.credit).not.toBeNull()
    })

    it('`paymentMethods` reads `credit` through the activity route', async () => {
      const route = url(`/${CATALOGUE_TAG}/${ACTIVITIES_PATH}/${ACT.squash}`)
      const before = await request(server()).get(route).set(as('test-centre-admin')).expect(200)
      expect((before.body as { paymentMethods: string[] }).paymentMethods).toContain('credit')
    })
  })

  describe('confirming from credit', () => {
    it('full credit confirms as `confirmed_paid`: one credit receipt, no gateway, one mail, zero-sum', async () => {
      await setCredit(CUSTOMER, 1_000_000)
      const held = await holdFor()
      const totalMinor = held.price.totalMinor
      const sumBefore = await ledgerSum()
      const res = await confirm(held, 'credit', { credit: { expectedMinor: totalMinor } }).expect(200)
      expect((res.body as { bookings: { status: string }[] }).bookings[0]?.status).toBe('confirmed_paid')
      expect(await bookingsOf(held.orderId)).toEqual([
        expect.objectContaining({ status: 'confirmed_paid', payLater: false, holdExpiresAt: null }),
      ])
      const [payment, ...others] = await creditPaymentsOf(held.orderId)
      expect(others).toEqual([])
      expect(payment).toMatchObject({ status: 'paid', amountMinor: totalMinor, roundingMinor: 0, testMode: true })
      expect(payment?.parts).toEqual([
        expect.objectContaining({ amountMinor: totalMinor, bookingId: held.bookings[0]?.id }),
      ])
      expect(payment?.documents).toEqual([expect.objectContaining({ kind: 'receipt' })])
      expect(payment?.documents[0]?.number).toMatch(/^TEST-/)
      expect(await onJih((tx) => tx.payment.count({ where: { heldOrderId: held.orderId } }))).toBe(0)
      expect(await balanceOf()).toBe(1_000_000 - totalMinor)
      expect(await mails(held.orderId)).toBe(1)
      expect(await ledgerSum()).toBe(sumBefore)
    })

    it('without a gateway account the draw is not test money', async () => {
      await setCredit(CUSTOMER, 1_000_000)
      const held = await holdFor()
      await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      try {
        await confirm(held, 'credit', { credit: { expectedMinor: held.price.totalMinor } }).expect(200)
        const [payment] = await creditPaymentsOf(held.orderId)
        expect(payment?.testMode).toBe(false)
        expect(payment?.documents[0]?.number).not.toMatch(/^TEST-/)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: null } }))
      }
    })

    it('credit + desk stays unpaid for the rest, where pay later is allowed', async () => {
      await setCredit(CUSTOMER, 10_000)
      const held = await holdFor()
      await confirm(held, 'pay_later', { credit: { expectedMinor: 10_000 } }).expect(200)
      expect(await bookingsOf(held.orderId)).toEqual([
        expect.objectContaining({ status: 'confirmed_unpaid', payLater: true }),
      ])
      expect(await balanceOf()).toBe(0)
      const [payment] = await creditPaymentsOf(held.orderId)
      expect(payment?.amountMinor).toBe(10_000)
      const [desk] = await bookingsOf(held.orderId)
      const deskDetail = await request(server())
        .get(url(`/me/bookings/${desk?.id ?? ''}`))
        .set(as('test-customer'))
        .expect(200)
      expect(deskDetail.body).toEqual(expect.objectContaining({ creditMinor: 10_000, gatewayMinor: 0 }))
    })

    it('credit + desk is refused where pay later is not allowed, and nothing is drawn', async () => {
      await setCredit(NO_PAY_LATER, 10_000)
      const held = await holdFor('test-customer-watch')
      const res = await confirm(held, 'pay_later', { credit: { expectedMinor: 10_000 } }, 'test-customer-watch').expect(
        409,
      )
      expect((res.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      expect(await balanceOf(NO_PAY_LATER)).toBe(10_000)
    })

    it('`remainder: credit` is refused unless the draw covers everything, and without a draw', async () => {
      await setCredit(CUSTOMER, 10_000)
      const held = await holdFor()
      const short = await confirm(held, 'credit', { credit: { expectedMinor: 10_000 } }).expect(409)
      expect((short.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      const none = await confirm(held, 'credit').expect(409)
      expect((none.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
      expect(await balanceOf()).toBe(10_000)
    })

    it('a stale figure answers CREDIT_CHANGED with the one that holds, and writes nothing', async () => {
      await setCredit(CUSTOMER, 10_000)
      const held = await holdFor()
      await setCredit(CUSTOMER, 8_000)
      const res = await confirm(held, 'pay_later', { credit: { expectedMinor: 10_000 } }).expect(409)
      expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['8000'] })
      expect((await bookingsOf(held.orderId))[0]?.status).toBe('held')
      const started409 = await pay(held, { credit: { expectedMinor: 10_000 } }).expect(409)
      expect(started409.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['8000'] })
      expect(await onJih((tx) => tx.payment.count({ where: { heldOrderId: held.orderId } }))).toBe(0)
    })

    it('a customer who must prepay, with no gateway, can still hold and finish from credit', async () => {
      await setCredit(NO_PAY_LATER, 1_000_000)
      await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      try {
        const held = await holdFor('test-customer-watch')
        expect(held.price.checkout.remainderMethods).toEqual(['credit'])
        await confirm(
          held,
          'credit',
          { credit: { expectedMinor: held.price.totalMinor } },
          'test-customer-watch',
        ).expect(200)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: null } }))
      }
    })

    it('the cards: credit draws the remainder after them, and what they can still cover is capped by what credit settled', async () => {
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
      await setCredit(CUSTOMER, 1_000_000)
      const held = await holdFor()
      const booking = await onJih((tx) => tx.booking.findFirstOrThrow({ where: { orderId: held.orderId } }))
      const priced = await request(server())
        .post(url(`/${BOOKING_PATH}/${PRICE_PATH}`))
        .set(as('test-customer'))
        .send({
          activityId: ACT.squash,
          resourceId: held.bookings[0]?.resource.id,
          startsAt: booking.startsAt,
          minutes: 60,
          addOns: [],
          benefitCards: { providerId: multiSport.id, cards: 1 },
        })
        .expect(200)
      const body = priced.body as { benefit: { remainderMinor: number }; checkout: Checkout }
      const { remainderMinor } = body.benefit
      expect(remainderMinor).toBeLessThan(held.price.totalMinor)
      expect(body.checkout.credit?.drawMinor).toBe(remainderMinor)
      expect(body.checkout.remainderMethods).toContain('credit')
      await confirm(held, 'credit', {
        benefitCards: { providerId: multiSport.id, cards: 1, expectedRemainderMinor: remainderMinor },
        credit: { expectedMinor: remainderMinor },
      }).expect(200)
      const [row] = await bookingsOf(held.orderId)
      expect(row).toMatchObject({ status: 'confirmed_unpaid', payLater: true })
      expect(await balanceOf()).toBe(1_000_000 - remainderMinor)
      const settled = await onJih((tx) => settledByBooking(tx, [booking.id]))
      expect(settled.get(booking.id)).toBe(remainderMinor)
      // What the check-in reads: two cards would cover the whole court, but credit already settled its share.
      const row2 = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: booking.id }, select: BOOKING_COVERAGE_SELECT }),
      )
      expect(coverageOf(coverageCourtOf(row2, remainderMinor), 2, 30).coveredMinor).toBe(
        held.price.totalMinor - remainderMinor,
      )
    })
  })

  describe('credit + card', () => {
    it('worked example B in a two-court order: reserved at the start, posted at PAID, in display order, the parts agreeing', async () => {
      await setCredit(CUSTOMER, 0)
      const held = await holdFor('test-customer', [1, 2])
      const [first, second] = held.price.courts.map((c) => c.totalMinor)
      if (first === undefined || second === undefined) throw new Error('A two-court order has two prices.')
      const drawMinor = first + 1_000
      await setCredit(CUSTOMER, drawMinor + 700)
      const fresh = await reread(held)
      expect(fresh.price.checkout.credit?.drawMinor).toBe(drawMinor + 700)
      await setCredit(CUSTOMER, drawMinor)
      const sumBefore = await ledgerSum()

      const paymentId = await started(held, { credit: { expectedMinor: drawMinor } })
      const live = await paymentOf(paymentId)
      expect(live).toMatchObject({ amountMinor: second - 1_000, creditReservedMinor: drawMinor, tender: 'gateway' })
      // `available` drops at once and `balance` does not, and no entry is written.
      expect(await wallet()).toMatchObject({ balanceMinor: drawMinor, availableMinor: 0 })
      expect(await creditPaymentsOf(held.orderId)).toEqual([])
      const gatewayParts = await onJih((tx) =>
        tx.paymentPart.findMany({ where: { paymentId }, orderBy: { id: 'asc' } }),
      )
      const [court1, court2] = await bookingsOf(held.orderId)
      expect(gatewayParts).toEqual([expect.objectContaining({ bookingId: court2?.id, amountMinor: second - 1_000 })])
      // A reload resumes it, with the credit line in it.
      expect((await reread(held)).pendingPayment).toMatchObject({ paymentId, creditDrawMinor: drawMinor })

      expect((await paid(paymentId)).outcome).toBe('paid')
      const [creditPayment, ...others] = await creditPaymentsOf(held.orderId)
      expect(others).toEqual([])
      expect(creditPayment).toMatchObject({ amountMinor: drawMinor, status: 'paid', testMode: true })
      expect(creditPayment?.parts).toEqual([
        expect.objectContaining({ bookingId: court1?.id, amountMinor: first }),
        expect.objectContaining({ bookingId: court2?.id, amountMinor: 1_000 }),
      ])
      // A court the credit paid whole has no part of the gateway's, and still follows the money.
      expect((await bookingsOf(held.orderId)).map((row) => row.status)).toEqual(['confirmed_paid', 'confirmed_paid'])
      expect(await wallet()).toMatchObject({ balanceMinor: 0, availableMinor: 0 })
      const settled = await onJih((tx) => settledByBooking(tx, [court1?.id ?? '', court2?.id ?? '']))
      expect(settled.get(court1?.id ?? '')).toBe(first)
      expect(settled.get(court2?.id ?? '')).toBe(second)
      const documents = await onJih((tx) =>
        tx.billingDocument.findMany({ where: { paymentId: { in: [paymentId, creditPayment?.id ?? ''] } } }),
      )
      expect(documents.map((document) => document.kind)).toEqual(['receipt', 'receipt'])
      expect(await mails(held.orderId)).toBe(1)
      expect(await ledgerSum()).toBe(sumBefore)
      // Review Focus 11: two receipts, one confirmation, and one receipt mail: the gateway's, the money that arrived.
      await new BillingDocumentsRenderStep(
        app.get(TenantDb),
        app.get(DocumentService, { strict: false }),
        app.get(DocumentBytes, { strict: false }),
        app.get(CustomLogger),
      ).run(JIH)
      const receiptMails = await onJih((tx) =>
        tx.notificationOutbox.findMany({
          where: { kind: 'payment_receipt', dedupeKey: { in: documents.map((one) => `payment_receipt:${one.id}`) } },
          select: { dedupeKey: true },
        }),
      )
      const gatewayReceipt = documents.find((document) => document.paymentId === paymentId)
      expect(receiptMails).toEqual([{ dedupeKey: `payment_receipt:${gatewayReceipt?.id ?? ''}` }])
    })

    it('a second refresh posts nothing more', async () => {
      await setCredit(CUSTOMER, 5_000)
      const held = await holdFor()
      const paymentId = await started(held, { credit: { expectedMinor: 5_000 } })
      await paid(paymentId)
      freezeDate(after(20_000).toISOString())
      await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`).expect(200)
      expect(await creditPaymentsOf(held.orderId)).toHaveLength(1)
      expect(await balanceOf()).toBe(0)
    })

    describe('every exit lapses the reservation', () => {
      const reservedFor = async (extra: object = {}) => {
        await setCredit(CUSTOMER, 5_000)
        const held = await holdFor()
        const paymentId = await started(held, { credit: { expectedMinor: 5_000 }, ...extra })
        expect(await wallet()).toMatchObject({ balanceMinor: 5_000, availableMinor: 0 })
        return { held, paymentId }
      }
      const lapsed = async (orderId: string) => {
        expect(await wallet()).toMatchObject({ balanceMinor: 5_000, availableMinor: 5_000 })
        expect(await creditPaymentsOf(orderId)).toEqual([])
      }

      it('the customer cancels', async () => {
        const { held, paymentId } = await reservedFor()
        await post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`).expect(200)
        await lapsed(held.orderId)
      })

      it('the gateway cancels', async () => {
        const { held, paymentId } = await reservedFor()
        comgateFake.cancelByPayer((await paymentOf(paymentId)).providerTransactionId ?? '')
        freezeDate(after(6_000).toISOString())
        await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`).expect(200)
        await lapsed(held.orderId)
      })

      it('the gateway fails to create it', async () => {
        await setCredit(CUSTOMER, 5_000)
        const held = await holdFor()
        comgateFake.failNextCreate()
        await pay(held, { credit: { expectedMinor: 5_000 } }).expect(502)
        await lapsed(held.orderId)
      })

      it('reconcile gave up: past its 8 days the payment no longer counts', async () => {
        const { held, paymentId } = await reservedFor()
        await onJih(
          (tx) =>
            tx.$executeRaw`UPDATE payment SET created_at = ${after(-9 * DAY)}::timestamptz AT TIME ZONE 'UTC' WHERE id = ${paymentId}::uuid`,
        )
        await lapsed(held.orderId)
      })

      it('late money draws nothing at all', async () => {
        const { held, paymentId } = await reservedFor()
        await post(`${mine(paymentId)}/${PAYMENT_CANCEL_PATH}`).expect(200)
        await sweep(after(11 * MINUTE))
        expect((await bookingsOf(held.orderId))[0]?.status).toBe('expired')
        comgateFake.payLate((await paymentOf(paymentId)).providerTransactionId ?? '')
        freezeDate(after(12 * MINUTE).toISOString())
        const res = await post(`${mine(paymentId)}/${PAYMENT_REFRESH_PATH}`).expect(200)
        expect((res.body as { outcome: string }).outcome).toBe('returned')
        await lapsed(held.orderId)
      })
    })

    describe('during a live payment (Review Focus 1)', () => {
      it('a desk spend above `available` is refused', async () => {
        await setCredit(CUSTOMER, 5_000)
        const unpaid = await holdFor()
        await confirm(unpaid, 'pay_later').expect(200)
        const part = await onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId: unpaid.orderId } }))
        await setCredit(CUSTOMER, 5_000)
        const held = await holdFor()
        await started(held, { credit: { expectedMinor: 5_000 } })
        const res = await request(server())
          .post(url(`/${RECEPTION_PAYMENTS_PATH}`))
          .set(as('test-reception'))
          .send({
            clientRequestId: randomUUID(),
            items: [{ duePartId: part.id, bookingId: unpaid.bookings[0]?.id, amountMinor: 5_000 }],
            tenders: [{ tender: 'credit', amountMinor: 5_000 }],
          })
          .expect(409)
        expect(res.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['0'] })
      })

      it('a payout leaves it out', async () => {
        await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: true } }))
        await setCredit(CUSTOMER, 5_000)
        const held = await holdFor()
        await started(held, { credit: { expectedMinor: 5_000 } })
        const payout = (expectedMinor: number) =>
          request(server())
            .post(url(`/${RECEPTION_CUSTOMERS_PATH}/${CREDIT_PAYOUTS_PATH.replace(':customerId', CUSTOMER)}`))
            .set(as('test-reception-refund'))
            .send({ clientRequestId: randomUUID(), expectedMinor, tender: 'cash' })
        const res = await payout(5_000).expect(409)
        expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
        await onJih((tx) =>
          tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: false } }),
        )
      })

      it('a second checkout sees what is left', async () => {
        await setCredit(CUSTOMER, 5_000)
        const held = await holdFor()
        await started(held, { credit: { expectedMinor: 5_000 } })
        const other = await holdFor()
        expect(other.price.checkout.credit).toMatchObject({ balanceMinor: 5_000, spendableMinor: 0, drawMinor: 0 })
        const res = await confirm(other, 'pay_later', { credit: { expectedMinor: 5_000 } }).expect(409)
        expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
      })
    })

    it('a shortfall at PAID returns the whole gateway payment and confirms nothing', async () => {
      await setCredit(CUSTOMER, 5_000)
      const held = await holdFor()
      const paymentId = await started(held, { credit: { expectedMinor: 5_000 } })
      const { amountMinor } = await paymentOf(paymentId)
      await setCredit(CUSTOMER, 4_000)
      const sumBefore = await ledgerSum()
      expect((await paid(paymentId)).outcome).toBe('returned')
      const refunds = await onJih((tx) => tx.refund.findMany({ where: { paymentId } }))
      expect(refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)).toBe(amountMinor)
      expect(refunds[0]).toMatchObject({ reason: 'payment_too_late', tender: 'gateway', target: 'original_method' })
      expect((await bookingsOf(held.orderId)).map((row) => row.status)).toEqual(['held'])
      expect(await creditPaymentsOf(held.orderId)).toEqual([])
      expect(await balanceOf()).toBe(4_000)
      expect(await mails(held.orderId)).toBe(0)
      expect(await ledgerSum()).toBe(sumBefore)
      // The hold keeps only a short time, enough to retry.
      const [row] = await bookingsOf(held.orderId)
      expect(row?.holdExpiresAt?.getTime()).toBeLessThanOrEqual(after(6_000 + 10 * MINUTE).getTime())
    })
  })

  describe('the deposit (BKG-7, Review Focus 9)', () => {
    const IDENTITY = 'test-customer-limited'

    it('below it the customer is blocked, and the message offers a top-up only where one is on', async () => {
      await limitRuleOn(LIMITED)
      await setCredit(LIMITED, DEPOSIT - 100)
      const hold = () => post(`/${BOOKINGS_PATH}`, IDENTITY).send(squash([3], nextSlot()))
      const off = await hold().expect(409)
      expect(off.body).toMatchObject({
        code: 'BOOKING_BLOCKED_LIMIT',
        message: 'You cancelled late too often recently: book at the reception for now.',
      })
      await onJih((tx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [50_000] } }),
      )
      const on = await hold().expect(409)
      expect(on.body).toMatchObject({
        code: 'BOOKING_BLOCKED_LIMIT',
        message: 'You cancelled late too often recently: top up your credit or book at the reception.',
      })
      await onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [] } }))
    })

    it('exactly at the deposit: nothing is spendable and a draw is refused', async () => {
      await limitRuleOn(LIMITED)
      await setCredit(LIMITED, DEPOSIT)
      const held = await holdFor(IDENTITY)
      expect(held.price.checkout.credit).toMatchObject({
        balanceMinor: DEPOSIT,
        spendableMinor: 0,
        depositMinor: DEPOSIT,
        drawMinor: 0,
      })
      const res = await pay(held, { credit: { expectedMinor: 1 } }, IDENTITY).expect(409)
      expect(res.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
    })

    it('one crown above it: one crown is spendable, and the reservation then counts against it', async () => {
      await limitRuleOn(LIMITED)
      await setCredit(LIMITED, DEPOSIT + 100)
      const held = await holdFor(IDENTITY)
      expect(held.price.checkout.credit).toMatchObject({ spendableMinor: 100, drawMinor: 100 })
      const paymentId = await started(held, { credit: { expectedMinor: 100 } }, IDENTITY)
      expect((await paymentOf(paymentId)).creditReservedMinor).toBe(100)
      expect(await wallet(IDENTITY)).toMatchObject({ balanceMinor: DEPOSIT + 100, availableMinor: DEPOSIT })
    })

    it('`remainder: credit` is refused below the deposit plus the price, and leaves exactly the deposit when it passes', async () => {
      await limitRuleOn(LIMITED)
      await setCredit(LIMITED, DEPOSIT + 100)
      const held = await holdFor(IDENTITY)
      const totalMinor = held.price.totalMinor
      expect(held.price.checkout.remainderMethods).not.toContain('credit')
      const refused = await confirm(held, 'credit', { credit: { expectedMinor: totalMinor } }, IDENTITY).expect(409)
      expect(refused.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['100'] })
      await setCredit(LIMITED, DEPOSIT + totalMinor)
      const fresh = await reread(held, IDENTITY)
      expect(fresh.price.checkout.remainderMethods).toContain('credit')
      await confirm(fresh, 'credit', { credit: { expectedMinor: totalMinor } }, IDENTITY).expect(200)
      expect(await balanceOf(LIMITED)).toBe(DEPOSIT)
    })

    it('a debt payment ignores it', async () => {
      await setCredit(LIMITED, DEPOSIT)
      await trusted(LIMITED, true)
      await feeOn(await unpaidOrder(IDENTITY), 40_000, 3)
      await trusted(LIMITED, false)
      await limitRuleOn(LIMITED)
      await post(debts, IDENTITY).send({ expectedMinor: 40_000 }).expect(201)
      expect(await balanceOf(LIMITED)).toBe(DEPOSIT - 40_000)
    })

    it('an unpaid booking leaves it there: a court not yet played is no debt (§2.4 as corrected in the plan)', async () => {
      await setCredit(LIMITED, DEPOSIT)
      const held = await holdFor(IDENTITY)
      await trusted(LIMITED, true)
      await confirm(held, 'pay_later', {}, IDENTITY).expect(200)
      await trusted(LIMITED, false)
      await limitRuleOn(LIMITED)
      const refused = await post(orderSpend(held.orderId), IDENTITY).send({ expectedMinor: held.price.totalMinor })
      expect({ status: refused.status, body: refused.body as unknown }).toMatchObject({
        status: 409,
        body: { code: 'CREDIT_CHANGED', details: ['0'] },
      })
      expect(await balanceOf(LIMITED)).toBe(DEPOSIT)
      const [court] = await bookingsOf(held.orderId)
      expect((await detail(court?.id ?? '', IDENTITY)).orderCreditDrawMinor).toBe(0)

      await setCredit(LIMITED, DEPOSIT + 100)
      expect((await detail(court?.id ?? '', IDENTITY)).orderCreditDrawMinor).toBe(100)
      await post(orderSpend(held.orderId), IDENTITY).send({ expectedMinor: 100 }).expect(201)
      expect(await balanceOf(LIMITED)).toBe(DEPOSIT)
    })
  })

  describe('an unpaid booking', () => {
    it('two courts, one part paid already: the rest in display order, the parts agreeing with what is owed', async () => {
      const held = await holdFor('test-customer', [1, 2])
      const [first, second] = held.price.courts.map((c) => c.totalMinor)
      if (first === undefined || second === undefined) throw new Error('A two-court order has two prices.')
      await confirm(held, 'pay_later').expect(200)
      const [court1, court2] = await bookingsOf(held.orderId)
      await setCredit(CUSTOMER, 1_000)
      const partial = await post(orderSpend(held.orderId)).send({ expectedMinor: 1_000 }).expect(201)
      expect((partial.body as { amountMinor: number; bookingIds: string[] }).bookingIds).toEqual([court1?.id])
      expect(await balanceOf()).toBe(0)
      expect((await bookingsOf(held.orderId)).map((row) => row.status)).toEqual([
        'confirmed_unpaid',
        'confirmed_unpaid',
      ])

      await setCredit(CUSTOMER, 1_000_000)
      const rest = first + second - 1_000
      const stale = await post(orderSpend(held.orderId))
        .send({ expectedMinor: rest + 1 })
        .expect(409)
      expect(stale.body).toMatchObject({ code: 'CREDIT_CHANGED', details: [String(rest)] })
      const res = await post(orderSpend(held.orderId)).send({ expectedMinor: rest }).expect(201)
      expect(res.body).toMatchObject({
        status: 'paid',
        outcome: 'paid',
        amountMinor: rest,
        bookingIds: [court1?.id, court2?.id],
        documents: [expect.objectContaining({ kind: 'receipt' })],
      })
      expect((await bookingsOf(held.orderId)).map((row) => row.status)).toEqual(['confirmed_paid', 'confirmed_paid'])
      const settled = await onJih((tx) => settledByBooking(tx, [court1?.id ?? '', court2?.id ?? '']))
      expect(settled.get(court1?.id ?? '')).toBe(first)
      expect(settled.get(court2?.id ?? '')).toBe(second)

      const nothing = await post(orderSpend(held.orderId)).send({ expectedMinor: 1 }).expect(409)
      expect((nothing.body as { code: string }).code).toBe('NOTHING_DUE')
    })

    describe('what stands in its way, and not in the way of a debt', () => {
      const unpaidWithDebt = async () => {
        const held = await holdFor('test-customer')
        await confirm(held, 'pay_later').expect(200)
        const [court] = await bookingsOf(held.orderId)
        await setCredit(CUSTOMER, 1_000)
        return { orderId: held.orderId, courtId: court?.id ?? '' }
      }
      const expectCode = (res: request.Response, code: string) => {
        expect({ status: res.status, code: (res.body as { code?: string }).code }).toEqual({ status: 409, code })
      }

      it('the figure on the detail is the one the route draws', async () => {
        const { orderId, courtId } = await unpaidWithDebt()
        expect((await detail(courtId)).orderCreditDrawMinor).toBe(1_000)
        await post(orderSpend(orderId)).send({ expectedMinor: 1_000 }).expect(201)
      })

      it("an activity's credit off refuses the order and hides the figure; a debt stays payable from credit", async () => {
        const { orderId, courtId } = await unpaidWithDebt()
        await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { paymentMethods: ['gateway'] } }))
        try {
          expectCode(await post(orderSpend(orderId)).send({ expectedMinor: 1_000 }), 'PAYMENT_METHOD_UNAVAILABLE')
          expect((await detail(courtId)).orderCreditDrawMinor).toBe(0)
          expect(await balanceOf()).toBe(1_000)
          await feeOn(orderId, 500, 3)
          await post(debts).send({ expectedMinor: 500 }).expect(201)
          expect(await balanceOf()).toBe(500)
        } finally {
          await onJih((tx) =>
            tx.activity.update({
              where: { id: ACT.squash },
              data: { paymentMethods: ['gateway', 'credit', 'pass', 'voucher'] },
            }),
          )
        }
      })

      it('a staff block refuses the order and hides the figure; a debt stays payable from credit', async () => {
        const { orderId, courtId } = await unpaidWithDebt()
        await onJih(async (tx) => {
          const { id: blockedByStaffId } = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH } })
          await tx.customerProfile.update({
            where: { id: CUSTOMER },
            data: { blockedAt: new Date(NOW), blockReason: 'Testing.', blockedByStaffId },
          })
        })
        try {
          expectCode(await post(orderSpend(orderId)).send({ expectedMinor: 1_000 }), 'BOOKING_BLOCKED')
          expect((await detail(courtId)).orderCreditDrawMinor).toBe(0)
          expect(await balanceOf()).toBe(1_000)
          await feeOn(orderId, 500, 3)
          await post(debts).send({ expectedMinor: 500 }).expect(201)
          expect(await balanceOf()).toBe(500)
        } finally {
          await onJih((tx) =>
            tx.customerProfile.update({
              where: { id: CUSTOMER },
              data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
            }),
          )
        }
      })
    })

    it('a held order has nothing to spend on yet', async () => {
      await setCredit(CUSTOMER, 1_000)
      const held = await holdFor()
      const res = await post(orderSpend(held.orderId)).send({ expectedMinor: 1_000 }).expect(409)
      expect((res.body as { code: string }).code).toBe('NOTHING_DUE')
    })
  })

  describe('debts (BKG-13)', () => {
    const owed = () => onJih((tx) => outstandingRows(tx, { profileId: CUSTOMER }))
    const holdAnswer = () => post(`/${BOOKINGS_PATH}`).send(squash([5], nextSlot()))

    it('worked example D: 100 against 400 draws 100, 300 stays a debt and the block stays until it is 0', async () => {
      await setCredit(CUSTOMER, 10_000)
      const fee = await plantFee(40_000, 3)
      const res = await post(debts).send({ expectedMinor: 10_000 }).expect(201)
      expect(res.body).toEqual([
        expect.objectContaining({ status: 'paid', amountMinor: 10_000, orderIds: [fee.orderId] }),
      ])
      expect(await balanceOf()).toBe(0)
      const [row] = (await owed()).filter((one) => one.duePartId === fee.duePartId)
      expect(row?.outstandingMinor).toBe(30_000)
      const blocked = await holdAnswer().expect(409)
      expect(blocked.body).toMatchObject({ code: 'BOOKING_BLOCKED_DEBT', details: ['30000'] })

      await setCredit(CUSTOMER, 30_000)
      await post(debts).send({ expectedMinor: 30_000 }).expect(201)
      expect(await balanceOf()).toBe(0)
      const clear = await holdAnswer()
      expect(clear.status).toBe(201)
    })

    it('across orders, oldest due first, one payment per order, each with its receipt', async () => {
      const orders = [await unpaidOrder(), await unpaidOrder()]
      const younger = await feeOn(orders[0] ?? '', 20_000, 1)
      const older = await feeOn(orders[1] ?? '', 30_000, 5)
      await setCredit(CUSTOMER, 40_000)
      const res = await post(debts).send({ expectedMinor: 40_000 }).expect(201)
      const answers = res.body as { amountMinor: number; orderIds: string[]; documents: { kind: string }[] }[]
      expect(answers.map(({ amountMinor, orderIds }) => ({ amountMinor, orderIds }))).toEqual([
        { amountMinor: 30_000, orderIds: [older.orderId] },
        { amountMinor: 10_000, orderIds: [younger.orderId] },
      ])
      expect(answers.flatMap((answer) => answer.documents.map((document) => document.kind))).toEqual([
        'receipt',
        'receipt',
      ])
      const [row] = (await owed()).filter((one) => one.duePartId === younger.duePartId)
      expect(row?.outstandingMinor).toBe(10_000)
    })

    it('draws only what the balance holds, refuses a stale figure and answers NOTHING_DUE with no debt', async () => {
      await setCredit(CUSTOMER, 5_000)
      const none = await post(debts).send({ expectedMinor: 5_000 }).expect(409)
      expect((none.body as { code: string }).code).toBe('NOTHING_DUE')
      await plantFee(40_000, 3)
      const stale = await post(debts).send({ expectedMinor: 40_000 }).expect(409)
      expect(stale.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['5000'] })
      await setCredit(CUSTOMER, 0)
      const empty = await post(debts).send({ expectedMinor: 5_000 }).expect(409)
      expect(empty.body).toMatchObject({ code: 'CREDIT_CHANGED', details: ['0'] })
    })

    it('works with no gateway: credit needs none', async () => {
      await setCredit(CUSTOMER, 40_000)
      await plantFee(40_000, 3)
      await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: new Date(NOW) } }))
      try {
        await post(debts).send({ expectedMinor: 40_000 }).expect(201)
      } finally {
        await onJih((tx) => tx.paymentGatewayAccount.updateMany({ data: { archivedAt: null } }))
      }
    })
  })
})
