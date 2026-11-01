import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { reservationOf, snapshotOf } from '../../src/booking/bookings/checkout-snapshot'
import { BOOKING_PATH, PRICE_PATH } from '../../src/booking/config'
import { AppConfigService } from '../../src/config/app-config.service'
import { CustomLogger } from '../../src/logging/logger.service'
import {
  COMGATE_NOTIFY_PATH,
  MY_PAYMENTS_PATH,
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_CANCEL_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { creditBalance } from '../../src/sales/ledger/balances'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { AT_10, createCode, jih, NOW } from '../products/code-fixtures'
import { PriceBody, TenderChoice, tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts, JIH, JIH_TIERS, setJihTiers } from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const CUSTOMER = PEOPLE_IDS.jihCustomer
const SQUASH = CATALOGUE_IDS.activities.squash
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
/** Squash on Thursday at 10:00, as test-customer is priced. */
const COURT_MINOR = 22_000
const VOUCHER_MINOR = 15_000
const CODE = 'DDDD-EEEE-FFFF-'
let codes = 0
const nextCode = () => {
  codes += 1
  return `${CODE}${String(codes).padStart(4, '0')}`
}

/** Passes design §4.1, §14 "Tender order, `pay`", plan V9, Review Focus 3 and 15: a remainder for the gateway. */
describe('Tenders on a gateway payment', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let customer: ReturnType<ReturnType<typeof tenderFixtures>['as']>
  let clock = Date.parse(NOW)
  let racketId = ''

  const server = () => app.getHttpServer()
  const payUrl = (orderId: string) => jih(`/${PAY_ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`)
  const auth = getAuthHeader('test-customer')

  /** The body as a checkout sends it, from the price it was shown. */
  const payBody = (priced: PriceBody, choice: TenderChoice, extra: object = {}) => {
    const { passId, ...codesOf } = choice
    return {
      addOns: [],
      acceptTermsVersion: null,
      channel: 'all',
      expectedFingerprint: priced.fingerprint,
      ...codesOf,
      ...(passId === undefined ? {} : { pass: { passId, expectedUses: priced.pass?.usesNeeded ?? 0 } }),
      expectedRemainderMinor: priced.remainderMinor,
      ...extra,
    }
  }
  const courts = (ns: readonly number[]) => ns.map((n) => ({ n }))
  /** Price, hold and start, as shown. */
  const start = async (ns: readonly number[], choice: TenderChoice, extra: object = {}) => {
    const priced = (await customer.price(courts(ns), choice)).body as PriceBody
    const held = await customer.hold(courts(ns))
    const res = await request(server())
      .post(payUrl(held.orderId))
      .set(auth)
      .send(payBody(priced, choice, extra))
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const { paymentId } = res.body as { paymentId: string }
    const payment = await f.onJih((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: { orderBy: { id: 'asc' } } } }),
    )
    return { ...held, priced, paymentId, payment, transId: payment.providerTransactionId ?? '' }
  }
  const refresh = async (paymentId: string) => {
    clock += 6_000
    freezeDate(new Date(clock).toISOString())
    const res = await request(server())
      .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
      .set(auth)
      .expect(200)
    return res.body as { status: string; outcome: string; refunds: { amountMinor: number }[] }
  }
  const paid = async (started: { transId: string; paymentId: string }) => {
    comgateFake.pay(started.transId)
    return refresh(started.paymentId)
  }
  const cancel = (paymentId: string) =>
    request(server())
      .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_CANCEL_PATH}`))
      .set(auth)
      .expect(200)

  /** Every transaction touching the order, oldest first, by kind. */
  const kindsOf = (orderId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { account: { kind: 'order', orderId } },
        select: { transactionId: true, transaction: { select: { kind: true } } },
        orderBy: { id: 'asc' },
      })
      const byTransaction = new Map(rows.map((row) => [row.transactionId, row.transaction.kind]))
      return [...byTransaction.values()]
    })
  const orderBalance = (orderId: string) =>
    f.onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    f.onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const voucherLeft = (voucherId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.ledgerEntry.findMany({
        where: { account: { giftVoucherId: voucherId } },
        select: { amountMinor: true },
      })
      return 0 - rows.reduce((sum, row) => sum + Number(row.amountMinor), 0)
    })
  const statusesOf = (orderId: string) =>
    f.onJih(async (tx) => {
      const rows = await tx.booking.findMany({
        where: { orderId },
        select: { status: true },
        orderBy: { resource: { sortOrder: 'asc' } },
      })
      return rows.map(({ status }) => status)
    })
  const usesOf = (passId: string) =>
    f.onJih(async (tx) => {
      const { usesGranted, uses } = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId: SQUASH },
        select: { usesGranted: true, uses: { select: { delta: true } } },
      })
      return uses.reduce((sum, use) => sum + use.delta, usesGranted)
    })
  const moveUses = (passId: string, delta: number) =>
    f.onJih(async (tx) => {
      const { id: allowanceId } = await tx.passAllowance.findFirstOrThrow({
        where: { passId, activityId: SQUASH },
        select: { id: true },
      })
      await tx.passUse.create({
        data: { centreId: JIH, allowanceId, actorKind: 'system', kind: 'adjustment', delta, reason: 'recording_error' },
      })
    })
  /** A voucher of `valueMinor` and its code. */
  const voucherWith = async (valueMinor = VOUCHER_MINOR) => {
    const code = nextCode()
    const id = await f.voucherOf(
      await f.voucher({ priceMinor: valueMinor, voucherValueMinor: valueMinor }),
      CUSTOMER,
      code,
    )
    return { code, id }
  }
  /** A pass with `uses` left on Squash. */
  const passWith = async (uses: number) => {
    const passId = await f.passOf(await f.mix8(), CUSTOMER)
    if (uses !== 5) await moveUses(passId, uses - 5)
    return passId
  }
  const check = (code: string) =>
    request(server())
      .post(jih(`/${CODES_PATH}/${CHECK_PATH}`))
      .set(auth)
      .send({ code, activityId: SQUASH })
      .expect(200)
  const priceOf = (ns: readonly number[], choice: TenderChoice) => customer.price(courts(ns), choice)
  /** What a second order sees of the pass. */
  const offeredUses = async (passId: string) => {
    const { checkout } = (await priceOf([4], {})).body as PriceBody
    return checkout.passOffers.find((offer) => offer.passId === passId)?.remaining ?? null
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    customer = f.as('test-customer')
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(jih(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    const racket = await f.onJih((tx) =>
      tx.addOn.findFirstOrThrow({ where: { activityId: SQUASH, name: 'Zapůjčení rakety' }, select: { id: true } }),
    )
    racketId = racket.id
  })

  beforeEach(async () => {
    comgateFake.reset()
    clock = Date.parse(NOW)
    freezeDate(NOW)
    await f.onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.codeAttempt.deleteMany({ where: { centreId: JIH } })
    })
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await f.onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
    await db.refund.updateMany({ where: { status: { in: ['pending', 'sending'] } }, data: { status: 'needs_check' } })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the route', () => {
    it('401 without a token', async () => {
      await expectSignedIn(app, 'post', payUrl('00000000-0000-4000-8000-000000000001'))
    })

    it('asks for the remainder shown with a code or a pass: its absence is 400, another figure 409', async () => {
      const { code } = await voucherWith()
      const priced = (await priceOf([1], { voucherCode: code })).body as PriceBody
      const { orderId } = await customer.hold(courts([1]))
      const { expectedRemainderMinor: _shown, ...without } = payBody(priced, { voucherCode: code })
      const missing = await request(server()).post(payUrl(orderId)).set(auth).send(without).expect(400)
      expect((missing.body as { code: string }).code).toBe('VALIDATION_FAILED')
      const stale = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(priced, { voucherCode: code }, { expectedRemainderMinor: 1 }))
      expect({ status: stale.status, code: (stale.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'TENDERS_CHANGED',
      })
      expect((stale.body as { details: string[] }).details).toEqual([String(COURT_MINOR - VOUCHER_MINOR)])
      expect(await kindsOf(orderId)).toEqual([])
    })

    it('has no gateway share when tenders leave nothing: 409, the customer confirms instead', async () => {
      const { code } = await voucherWith(COURT_MINOR)
      const priced = (await priceOf([1], { voucherCode: code })).body as PriceBody
      expect(priced.remainderMinor).toBe(0)
      const { orderId } = await customer.hold(courts([1]))
      const res = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(priced, { voucherCode: code }))
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'PAYMENT_METHOD_UNAVAILABLE',
      })
    })

    it('refuses a discount with a pass, and another customer’s pass reads as not applicable', async () => {
      const passId = await passWith(5)
      const { code } = await createCode(app, { kind: 'percent', value: 1000 })
      const priced = (await priceOf([1], { discountCode: code })).body as PriceBody
      const { orderId } = await customer.hold(courts([1]))
      const both = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(priced, { discountCode: code }, { pass: { passId, expectedUses: 1 }, expectedRemainderMinor: 0 }))
      expect({ status: both.status, code: (both.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'DISCOUNT_NOT_WITH_PASS',
      })
      const others = await f.passOf(await f.mix8(), PEOPLE_IDS.jihWatch)
      const plain = (await priceOf([1], {})).body as PriceBody
      const foreign = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(plain, {}, { pass: { passId: others, expectedUses: 1 }, expectedRemainderMinor: 0 }))
      expect({ status: foreign.status, code: (foreign.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'PASS_NOT_APPLICABLE',
      })
    })

    it('counts a wrong code once the start has rolled back, and refuses a right one while blocked', async () => {
      const priced = (await priceOf([1], {})).body as PriceBody
      const { orderId } = await customer.hold(courts([1]))
      const send = (voucherCode: string) =>
        request(server()).post(payUrl(orderId)).set(auth).send(payBody(priced, { voucherCode }))
      for (let i = 0; i < 10; i += 1) {
        const res = await send('NEEXISTUJE-000000000')
        expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
          status: 409,
          code: 'CODE_NOT_VALID',
        })
      }
      expect(await f.onJih((tx) => tx.codeAttempt.count({ where: { centreId: JIH } }))).toBe(10)
      const { code } = await voucherWith()
      const blocked = await send(code)
      expect({ status: blocked.status, code: (blocked.body as { code: string }).code }).toEqual({
        status: 429,
        code: 'CODE_ATTEMPTS_BLOCKED',
      })
      expect(await f.onJih((tx) => tx.payment.count({ where: { heldOrderId: orderId } }))).toBe(0)
    })

    it('logs no code with LOG_BODY_ENABLED=true, and the snapshot holds ids and amounts only (Review Focus 15)', async () => {
      expect(app.get(AppConfigService).log.bodyEnabled).toBe(true)
      const logger = app.get(CustomLogger)
      const spies = [
        jest.spyOn(logger, 'log'),
        jest.spyOn(logger, 'warn'),
        jest.spyOn(logger, 'error'),
        jest.spyOn(logger, 'errorWithCapture'),
      ]
      const { code, id } = await voucherWith()
      const started = await start([1], { voucherCode: code })
      const stored = JSON.stringify(started.payment.checkoutSnapshot)
      expect(stored).not.toContain(code)
      expect(stored).not.toContain(code.slice(-4))
      expect(snapshotOf(started.payment.checkoutSnapshot).voucher).toEqual({
        voucherId: id,
        amountMinor: VOUCHER_MINOR,
      })
      expect(spies.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call))).join('\n')).not.toContain(code)
    })
  })

  describe('a code limited per customer (review M2)', () => {
    const limited = () => createCode(app, { kind: 'percent', value: 2000, maxUsesPerCustomer: 1 })

    it('a live payment holds the use: a second order is refused until the first is given up', async () => {
      const { code } = await limited()
      const choice = { discountCode: code }
      const first = await start([1], choice)
      const priced = await customer.price(courts([2]), choice)
      expect({ status: priced.status, code: (priced.body as { code?: string }).code }).toEqual({
        status: 409,
        code: 'CODE_USED_UP',
      })
      await cancel(first.paymentId)
      const second = await start([2], choice)
      expect(second.payment.status).toBe('pending')
    })

    it('once paid the redemption counts, and the payment no longer counts twice', async () => {
      const { code, id } = await limited()
      const first = await start([1], { discountCode: code })
      await paid(first)
      const redemptions = await f.onJih((tx) => tx.discountCodeRedemption.count({ where: { discountCodeId: id } }))
      expect(redemptions).toBe(1)
      const priced = await customer.price(courts([2]), { discountCode: code })
      expect((priced.body as { code?: string }).code).toBe('CODE_USED_UP')
    })

    it('another customer is not stopped by this one’s live payment', async () => {
      const { code } = await limited()
      await start([1], { discountCode: code })
      const other = await f.as('test-customer-watch').price(courts([2]), { discountCode: code })
      expect(other.status).toBe(200)
    })
  })

  describe('before the money', () => {
    it('posts nothing, draws nothing and reserves by columns', async () => {
      const { code, id } = await voucherWith()
      const passId = await passWith(1)
      const { id: allowanceId } = await f.onJih((tx) =>
        tx.passAllowance.findFirstOrThrow({ where: { passId, activityId: SQUASH }, select: { id: true } }),
      )
      const before = await ledgerSum()

      const started = await start([1, 2], { passId, voucherCode: code })

      expect(started.priced).toMatchObject({
        totalMinor: 2 * COURT_MINOR,
        remainderMinor: COURT_MINOR - VOUCHER_MINOR,
        pass: { usesNeeded: 1, coveredMinor: COURT_MINOR },
        voucher: { amountMinor: VOUCHER_MINOR },
      })
      expect(started.payment).toMatchObject({
        status: 'pending',
        tender: 'gateway',
        amountMinor: COURT_MINOR - VOUCHER_MINOR,
        reservedVoucherId: id,
        reservedVoucherMinor: VOUCHER_MINOR,
        reservedAllowanceId: allowanceId,
        reservedUses: 1,
        creditReservedMinor: 0,
      })
      expect(started.payment.parts.map((part) => [part.bookingId, part.amountMinor])).toEqual([
        [started.bookingIds[1], COURT_MINOR - VOUCHER_MINOR],
      ])
      const snapshot = snapshotOf(started.payment.checkoutSnapshot)
      expect(snapshot.pass).toEqual({
        passId,
        allowanceId,
        usesNeeded: 1,
        courts: [{ bookingId: started.bookingIds[0], uses: 1, coveredMinor: COURT_MINOR }],
      })
      expect(reservationOf(snapshot)).toEqual({
        reservedVoucherId: id,
        reservedVoucherMinor: VOUCHER_MINOR,
        reservedAllowanceId: allowanceId,
        reservedUses: 1,
      })
      expect(await kindsOf(started.orderId)).toEqual([])
      expect(await f.onJih((tx) => tx.passUse.count({ where: { bookingId: { in: started.bookingIds } } }))).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(await usesOf(passId)).toBe(1)
      expect(await voucherLeft(id)).toBe(VOUCHER_MINOR)
      expect(await statusesOf(started.orderId)).toEqual(['held', 'held'])
    })

    it.each([
      ['a cancel', 'cancel'],
      ['a gateway that fails afterwards', 'fail'],
      ['8 days', 'age'],
    ])('a live reservation lowers what another order sees, until %s (Review Focus 3)', async (_name, exit) => {
      const { code, id } = await voucherWith()
      const passId = await passWith(1)
      expect(await offeredUses(passId)).toBe(1)

      const started = await start([1, 2], { passId, voucherCode: code })

      // Every read: the second order's price, its offers, the field's check, the desk's check, the desk's options.
      const second = await priceOf([3], { voucherCode: code })
      expect({ status: second.status, code: (second.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'VOUCHER_EMPTY',
      })
      expect(await offeredUses(passId)).toBeNull()
      expect((await check(code)).body).toMatchObject({ kind: 'voucher', reason: 'empty' })
      const desk = await request(server())
        .post(jih(`/reception/${CODES_PATH}/${CHECK_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ code })
        .expect(200)
      expect(desk.body).toMatchObject({ kind: 'voucher', reason: 'empty' })

      if (exit === 'cancel') await cancel(started.paymentId)
      if (exit === 'fail')
        await f.onJih((tx) => tx.payment.update({ where: { id: started.paymentId }, data: { status: 'failed' } }))
      if (exit === 'age')
        await f.onJih((tx) =>
          tx.payment.update({
            where: { id: started.paymentId },
            data: { createdAt: new Date(Date.parse(NOW) - 8 * 24 * 60 * 60 * 1000 - 60_000) },
          }),
        )

      expect(await offeredUses(passId)).toBe(1)
      expect((await check(code)).body).toMatchObject({ kind: 'voucher', reason: null })
      const back = (await priceOf([3], { voucherCode: code })).body as PriceBody
      expect(back.voucher).toMatchObject({ availableMinor: VOUCHER_MINOR, reservedMinor: 0 })
      expect(await voucherLeft(id)).toBe(VOUCHER_MINOR)
    })

    it('a gateway that fails at the start leaves no reservation', async () => {
      const { code } = await voucherWith()
      const priced = (await priceOf([1], { voucherCode: code })).body as PriceBody
      const { orderId } = await customer.hold(courts([1]))
      comgateFake.failNextCreate()
      const res = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(priced, { voucherCode: code }))
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 502,
        code: 'GATEWAY_UNAVAILABLE',
      })
      expect((await check(code)).body).toMatchObject({ kind: 'voucher', reason: null })
    })

    it('an expired hold posts nothing, and its reservation stops with the payment (Review Focus 3)', async () => {
      const { code, id } = await voucherWith()
      const passId = await passWith(1)
      const started = await start([1, 2], { passId, voucherCode: code })
      const before = await ledgerSum()

      await cancel(started.paymentId)
      await f.onJih((tx) =>
        tx.booking.updateMany({
          where: { orderId: started.orderId },
          data: { status: 'expired', holdExpiresAt: null },
        }),
      )

      expect(await kindsOf(started.orderId)).toEqual([])
      expect(await f.onJih((tx) => tx.passUse.count({ where: { bookingId: { in: started.bookingIds } } }))).toBe(0)
      expect(await ledgerSum()).toBe(before)
      expect(await usesOf(passId)).toBe(1)
      expect(await voucherLeft(id)).toBe(VOUCHER_MINOR)
      expect(await offeredUses(passId)).toBe(1)

      // Late money finds no hold: it goes back whole, and nothing was drawn.
      comgateFake.payLate(started.transId)
      const answer = await refresh(started.paymentId)
      expect(answer.outcome).toBe('returned')
      expect(answer.refunds.map((refund) => refund.amountMinor)).toEqual([started.payment.amountMinor])
      expect(await f.onJih((tx) => tx.passUse.count({ where: { bookingId: { in: started.bookingIds } } }))).toBe(0)
      expect(await voucherLeft(id)).toBe(VOUCHER_MINOR)
    })
  })

  describe('on PAID', () => {
    it('E12: the voucher takes what it has, the gateway the rest, each with its payment and a receipt', async () => {
      const { code, id } = await voucherWith()
      const started = await start([1], { voucherCode: code })
      expect(started.payment.amountMinor).toBe(COURT_MINOR - VOUCHER_MINOR)

      const answer = await paid(started)

      expect(answer.outcome).toBe('paid')
      expect(await kindsOf(started.orderId)).toEqual(['order_charge', 'voucher_redeem', 'payment'])
      expect(await orderBalance(started.orderId)).toBe(0)
      expect(await voucherLeft(id)).toBe(0)
      expect(await statusesOf(started.orderId)).toEqual(['confirmed_paid'])
      const voucherPayment = await f.onJih((tx) =>
        tx.payment.findFirstOrThrow({
          where: { tender: 'voucher', giftVoucherId: id },
          include: { parts: true, documents: true },
        }),
      )
      expect(voucherPayment).toMatchObject({
        status: 'paid',
        amountMinor: VOUCHER_MINOR,
        testMode: started.payment.testMode,
      })
      expect(voucherPayment.parts.map((part) => [part.bookingId, part.amountMinor])).toEqual([
        [started.bookingIds[0], VOUCHER_MINOR],
      ])
      expect(voucherPayment.documents).toHaveLength(1)
      expect(await f.onJih((tx) => tx.billingDocument.count({ where: { paymentId: started.paymentId } }))).toBe(1)
      expect(await ledgerSum()).toBe(0)
    })

    it('E12 cancelled at a fee (V8): the gateway’s money first, the fee stays on the voucher', async () => {
      await f.onJih((tx) => setJihTiers(tx, JIH_TIERS))
      const { code, id } = await voucherWith()
      const started = await start([1], { voucherCode: code })
      await paid(started)
      const [bookingId = ''] = started.bookingIds
      // 11 h before the court: the 50 % tier, 110 Kč on 220, and 70 Kč went through the gateway.
      freezeDate('2026-11-11T22:00:00.000Z')
      const url = jih(`/me/bookings/${bookingId}`)
      const shown = await request(server()).get(url).set(auth).expect(200)
      expect(shown.body.cancellation).toMatchObject({
        feeMinor: COURT_MINOR / 2,
        refundMinor: COURT_MINOR / 2,
        refundSplit: {
          gatewayMinor: COURT_MINOR - VOUCHER_MINOR,
          cashMinor: 0,
          terminalMinor: 0,
          voucherMinor: VOUCHER_MINOR - COURT_MINOR / 2,
        },
      })
      await request(server())
        .post(`${url}/cancel`)
        .set(auth)
        .send({ expectedFeeMinor: COURT_MINOR / 2 })
        .expect(200)
      const refunds = await f.onJih((tx) =>
        tx.refund.findMany({
          where: { bookingId },
          select: { tender: true, amountMinor: true, status: true },
          orderBy: { amountMinor: 'desc' },
        }),
      )
      expect(refunds).toEqual([
        // The seeded policy sends a customer's refund to credit: the gateway's money may go there, a voucher's never.
        { tender: null, amountMinor: COURT_MINOR - VOUCHER_MINOR, status: 'accepted' },
        { tender: 'voucher', amountMinor: VOUCHER_MINOR - COURT_MINOR / 2, status: 'accepted' },
      ])
      expect(await voucherLeft(id)).toBe(VOUCHER_MINOR - COURT_MINOR / 2)
      expect(await orderBalance(started.orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('E5 online: the pass covers the court it fits, the gateway the other', async () => {
      const passId = await passWith(1)
      const started = await start([1, 2], { passId })
      expect(started.payment.amountMinor).toBe(COURT_MINOR)

      await paid(started)

      expect(await kindsOf(started.orderId)).toEqual(['order_charge', 'pass_settlement', 'payment'])
      expect(await orderBalance(started.orderId)).toBe(0)
      expect(await usesOf(passId)).toBe(0)
      expect(await statusesOf(started.orderId)).toEqual(['confirmed_paid', 'confirmed_paid'])
      const uses = await f.onJih((tx) =>
        tx.passUse.findMany({
          where: { bookingId: { in: started.bookingIds } },
          select: { bookingId: true, delta: true, actorKind: true, actorStaffId: true },
        }),
      )
      expect(uses).toEqual([{ bookingId: started.bookingIds[0], delta: -1, actorKind: 'system', actorStaffId: null }])
      expect(await offeredUses(passId)).toBeNull()
      expect(await ledgerSum()).toBe(0)
    })

    it('E6: a pass takes the play, the gateway the add-on', async () => {
      const passId = await passWith(5)
      const addOns = [{ addOnId: racketId, quantity: 1 }]
      const body = {
        activityId: SQUASH,
        startsAt: AT_10,
        minutes: 60,
        courts: [{ resourceId: court(1), addOns }],
        passId,
      }
      const priced = (
        await request(server())
          .post(jih(`/${BOOKING_PATH}/${PRICE_PATH}`))
          .set(auth)
          .send(body)
          .expect(200)
      ).body as PriceBody
      expect(priced).toMatchObject({ totalMinor: COURT_MINOR + 5000, remainderMinor: 5000 })
      const { orderId, bookingIds } = await customer.hold(courts([1]))
      const res = await request(server())
        .post(payUrl(orderId))
        .set(auth)
        .send(payBody(priced, { passId }, { addOns: [{ bookingId: bookingIds[0], ...addOns[0] }] }))
        .expect(201)
      const { paymentId } = res.body as { paymentId: string }
      const { providerTransactionId, amountMinor } = await f.onJih((tx) =>
        tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
      )
      expect(amountMinor).toBe(5000)

      await paid({ transId: providerTransactionId ?? '', paymentId })

      expect(await kindsOf(orderId)).toEqual(['order_charge', 'pass_settlement', 'payment'])
      expect(await orderBalance(orderId)).toBe(0)
      expect(await usesOf(passId)).toBe(4)
      expect(await statusesOf(orderId)).toEqual(['confirmed_paid'])
    })

    it('with credit too: the pass, the voucher, then credit, then the gateway', async () => {
      const { code, id } = await voucherWith()
      const passId = await passWith(1)
      const balance = await f.onJih((tx) => creditBalance(tx, CUSTOMER))
      await f.onJih((tx) => plantCredit(tx, CUSTOMER, 2_000 - balance, new Date(NOW)))
      const started = await start([1, 2], { passId, voucherCode: code }, { credit: { expectedMinor: 2_000 } })
      expect(started.payment).toMatchObject({
        amountMinor: COURT_MINOR - VOUCHER_MINOR - 2_000,
        creditReservedMinor: 2_000,
      })

      await paid(started)

      expect(await kindsOf(started.orderId)).toEqual([
        'order_charge',
        'pass_settlement',
        'voucher_redeem',
        'credit_spend',
        'payment',
      ])
      expect(await orderBalance(started.orderId)).toBe(0)
      expect(await voucherLeft(id)).toBe(0)
      expect(await f.onJih((tx) => creditBalance(tx, CUSTOMER))).toBe(0)
      const parts = await f.onJih((tx) =>
        tx.paymentPart.findMany({
          where: { orderId: started.orderId },
          select: { bookingId: true, amountMinor: true, payment: { select: { tender: true } } },
          orderBy: { id: 'asc' },
        }),
      )
      expect(parts.map((part) => [part.payment.tender, part.bookingId, part.amountMinor]).sort()).toEqual(
        [
          ['credit', started.bookingIds[1], 2_000],
          ['gateway', started.bookingIds[1], COURT_MINOR - VOUCHER_MINOR - 2_000],
          ['voucher', started.bookingIds[1], VOUCHER_MINOR],
        ].sort(),
      )
      expect(await ledgerSum()).toBe(0)
    })

    it('the same notification twice: one draw, one voucher payment, one receipt each', async () => {
      const { code, id } = await voucherWith()
      const passId = await passWith(1)
      const started = await start([1, 2], { passId, voucherCode: code })
      const fake = comgateFake.pay(started.transId)
      if (!fake) throw new Error('The fake knows no such payment.')
      const push = () =>
        request(server())
          .post(jih(`/${COMGATE_NOTIFY_PATH}`))
          .send(comgateFake.notificationOf(fake))
          .expect(200)

      await push()
      await push()

      expect(await kindsOf(started.orderId)).toEqual(['order_charge', 'pass_settlement', 'voucher_redeem', 'payment'])
      expect(await usesOf(passId)).toBe(0)
      expect(await voucherLeft(id)).toBe(0)
      expect(await f.onJih((tx) => tx.payment.count({ where: { giftVoucherId: id, tender: 'voucher' } }))).toBe(1)
      expect(await f.onJih((tx) => tx.billingDocument.count({ where: { paymentId: started.paymentId } }))).toBe(1)
    })

    it('uses given back meanwhile do not cover a court the customer already paid the gateway for', async () => {
      const passId = await passWith(1)
      const started = await start([1, 2], { passId })
      await moveUses(passId, 3)

      await paid(started)

      expect(await usesOf(passId)).toBe(3)
      expect(await kindsOf(started.orderId)).toEqual(['order_charge', 'pass_settlement', 'payment'])
      expect(await orderBalance(started.orderId)).toBe(0)
      expect(await f.onJih((tx) => tx.refund.count({ where: { paymentId: started.paymentId } }))).toBe(0)
    })

    describe('a shortfall', () => {
      const expectWholeRefund = async (started: Awaited<ReturnType<typeof start>>, sum: number) => {
        const answer = await paid(started)
        expect(answer.outcome).toBe('returned')
        expect(answer.refunds.map((refund) => refund.amountMinor)).toEqual([started.payment.amountMinor])
        expect(await statusesOf(started.orderId)).toEqual(started.bookingIds.map(() => 'held'))
        expect(await kindsOf(started.orderId)).toEqual(['payment', 'refund'])
        expect(await f.onJih((tx) => tx.passUse.count({ where: { bookingId: { in: started.bookingIds } } }))).toBe(0)
        expect(await f.onJih((tx) => tx.discountCodeRedemption.count({ where: { orderId: started.orderId } }))).toBe(0)
        expect(await ledgerSum()).toBe(sum)
      }

      it('uses gone after a planted direct write: too late, whole refund, nothing half-confirmed', async () => {
        const passId = await passWith(1)
        const { code, id } = await voucherWith()
        const started = await start([1, 2], { passId, voucherCode: code })
        await moveUses(passId, -1)
        const spy = jest.spyOn(app.get(CustomLogger), 'errorWithCapture')

        await expectWholeRefund(started, await ledgerSum())

        expect(await voucherLeft(id)).toBe(VOUCHER_MINOR)
        expect(spy.mock.calls.map(([first]) => (first as { code?: string }).code)).toContain('TENDER_SHORT_AT_PAID')
      })

      it('a voided voucher: too late, whole refund, and the pass keeps its uses', async () => {
        const passId = await passWith(1)
        const { code, id } = await voucherWith()
        const started = await start([1, 2], { passId, voucherCode: code })
        await f.onJih((tx) => tx.giftVoucher.update({ where: { id }, data: { voidedAt: new Date(NOW) } }))

        await expectWholeRefund(started, await ledgerSum())

        expect(await usesOf(passId)).toBe(1)
      })

      it('a voucher with too little left: credit stays as it was too', async () => {
        const { code, id } = await voucherWith()
        const balance = await f.onJih((tx) => creditBalance(tx, CUSTOMER))
        await f.onJih((tx) => plantCredit(tx, CUSTOMER, 2_000 - balance, new Date(NOW)))
        const started = await start([1], { voucherCode: code }, { credit: { expectedMinor: 2_000 } })
        await f.onJih((tx) => tx.giftVoucher.update({ where: { id }, data: { voidedAt: new Date(NOW) } }))

        await expectWholeRefund(started, await ledgerSum())

        expect(await f.onJih((tx) => creditBalance(tx, CUSTOMER))).toBe(2_000)
      })
    })

    describe('a discount', () => {
      it('is redeemed only at PAID, and the snapshot names it by id', async () => {
        const { code, id } = await createCode(app, { kind: 'percent', value: 1000 })
        const started = await start([1], { discountCode: code })
        expect(started.priced).toMatchObject({ remainderMinor: 19_800 })
        expect(started.payment.amountMinor).toBe(19_800)
        expect(snapshotOf(started.payment.checkoutSnapshot).discountCodeId).toBe(id)
        expect(JSON.stringify(started.payment.checkoutSnapshot)).not.toContain(code)
        const redemptions = () =>
          f.onJih((tx) => tx.discountCodeRedemption.count({ where: { discountCodeId: id, orderId: started.orderId } }))
        expect(await redemptions()).toBe(0)

        await paid(started)

        expect(await redemptions()).toBe(1)
        expect(await orderBalance(started.orderId)).toBe(0)
        expect(await statusesOf(started.orderId)).toEqual(['confirmed_paid'])
      })

      it('confirms at PAID though its last use went meanwhile: the customer paid the price shown', async () => {
        const { code, id } = await createCode(app, { kind: 'percent', value: 1000, maxUses: 1 })
        const started = await start([1], { discountCode: code })
        const other = await f.onJih(async (tx) => {
          const { id: orderId } = await tx.order.create({
            data: { centreId: JIH, customerProfileId: CUSTOMER, currency: 'CZK' },
            select: { id: true },
          })
          await tx.discountCodeRedemption.create({
            data: { centreId: JIH, discountCodeId: id, orderId, customerProfileId: CUSTOMER },
          })
          return orderId
        })

        const answer = await paid(started)

        expect(answer.outcome).toBe('paid')
        expect(await statusesOf(started.orderId)).toEqual(['confirmed_paid'])
        expect(await f.onJih((tx) => tx.discountCodeRedemption.count({ where: { discountCodeId: id } }))).toBe(2)
        await f.onJih((tx) => tx.discountCodeRedemption.deleteMany({ where: { orderId: other } }))
      })
    })
  })
})
