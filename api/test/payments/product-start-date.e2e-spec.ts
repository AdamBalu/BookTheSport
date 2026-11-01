import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  BOOKING_PATH,
  BOOKINGS_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  PASS_OPTIONS_PATH,
  PASS_PATH,
  PRICE_PATH,
} from '../../src/booking/config'
import { fromLocalDate, toLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_PARAM, MERGE_PATH } from '../../src/customer-desk/config'
import {
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
  ORDER_PAY_PATH,
  PAY_ORDERS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  RECEPTION_PATH,
  RECEPTION_PRODUCT_SALES_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { DRAW_PATH, HOLDINGS_PATH, PRODUCTS_TAG, RECEPTION_PASSES_PATH, SHOP_PATH } from '../../src/products/config'
import { ProductsPersonalData } from '../../src/products/data/products-personal-data'
import { HoldingsDto } from '../../src/products/holdings/holdings.dto'
import { HoldingsService } from '../../src/products/holdings/holdings.service'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { jih, NOW, TODAY } from '../products/code-fixtures'
import { PriceBody, tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts, JIH, squashAt } from '../utils/my-bookings.utils'
import { expectSignedIn, expectStaffProtected } from '../utils/security.utils'

const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const WATCH = PEOPLE_IDS.jihWatch
const BLOCKED = PEOPLE_IDS.jihBlocked
const ORDERS = jih(`/${ME_PATH}/${MY_PRODUCT_ORDERS_PATH}`)
const SALES = jih(`/${RECEPTION_PRODUCT_SALES_PATH}`)
const HOLDINGS = jih(`/${ME_PATH}/${HOLDINGS_PATH}`)
const SHOP = jih(`/${ME_PATH}/${SHOP_PATH}`)
const product = (id: string) => jih(`/${PRODUCTS_TAG}/${id}`)
const myDates = (id: string) => jih(`/${ME_PATH}/${SHOP_PATH}/${id}/dates`)
const deskDates = (id: string) => jih(`/${RECEPTION_PATH}/${SHOP_PATH}/${id}/dates`)
/** The last day a customer may choose by default from TODAY, and the one after. */
const DAY_90 = '2027-02-08'
const DAY_91 = '2027-02-09'
const IN_30_DAYS = '2026-12-10'
const TODAY_OF_SALE = '2026-11-20'

/** Passes and memberships with a chosen start: who may choose what, what it issues, and what waits for that day. */
describe('A chosen start', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof tenderFixtures>
  let clock = Date.parse(NOW)

  const server = () => app.getHttpServer()
  const buyBody = (productId: string, validFrom?: string, clientRequestId: string = randomUUID()) => ({
    clientRequestId,
    productId,
    channel: 'all',
    acceptTermsVersion: null,
    ...(validFrom === undefined ? {} : { validFrom }),
  })
  const buy = (productId: string, validFrom?: string, identity: TestUsername = 'test-customer-watch') =>
    request(server()).post(ORDERS).set(getAuthHeader(identity)).send(buyBody(productId, validFrom))
  const sell = (sold: Pick<Product, 'id' | 'priceMinor'>, validFrom?: string, customerId: string = WATCH) =>
    request(server())
      .post(SALES)
      .set(getAuthHeader('test-reception'))
      .send({
        clientRequestId: randomUUID(),
        customerId,
        productId: sold.id,
        tenders: [{ tender: 'cash', amountMinor: sold.priceMinor }],
        ...(validFrom === undefined ? {} : { validFrom }),
      })
  const moveTo = (instant: string) => {
    clock = Date.parse(instant)
    freezeDate(instant)
  }
  const refresh = async (paymentId: string, identity: TestUsername = 'test-customer-watch') => {
    clock += 6_000
    freezeDate(new Date(clock).toISOString())
    return (
      await request(server())
        .post(jih(`/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(getAuthHeader(identity))
        .expect(200)
    ).body as { outcome: string }
  }
  const paymentOf = (paymentId: string) =>
    f.onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { parts: true } }))
  const started = async (productId: string, validFrom?: string, identity?: TestUsername) => {
    const res = await buy(productId, validFrom, identity)
    expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
      status: 201,
      body: null,
    })
    const { paymentId } = res.body as { paymentId: string }
    const payment = await paymentOf(paymentId)
    return { paymentId, transId: payment.providerTransactionId ?? '', payment }
  }
  const holdings = async (identity: TestUsername = 'test-customer-watch') =>
    (await request(server()).get(HOLDINGS).set(getAuthHeader(identity)).expect(200)).body as HoldingsDto
  const expectRefused = (res: request.Response, code: string, details?: string[]) => {
    const body = res.body as { code?: string; details?: string[] }
    expect({ status: res.status, code: body.code, ...(details ? { details: body.details } : {}) }).toEqual({
      status: 409,
      code,
      ...(details ? { details } : {}),
    })
  }
  const choosable = (data: Partial<Product> = {}) => f.mix8({ startChoice: true, startChoiceDays: 90, ...data })
  const passIdOf = async (paymentId: string) => {
    const { parts } = await paymentOf(paymentId)
    const pass = await f.onJih((tx) =>
      tx.pass.findFirstOrThrow({
        where: { orderLine: { orderId: parts[0]?.orderId ?? '' } },
        select: { id: true },
      }),
    )
    return pass.id
  }
  const passOfProduct = (holderProfileId: string, productId: string) =>
    f.onJih((tx) => tx.pass.findFirstOrThrow({ where: { holderProfileId, productId } }))
  const freshProfile = () =>
    f.onJih(async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: { centreId: JIH, language: 'cs', phoneE164: `+42073${String(Math.random()).slice(2, 9)}` },
        select: { id: true },
      })
      await tx.person.create({ data: { centreId: JIH, customerProfileId: id, firstName: 'Petr', lastName: 'Novák' } })
      return id
    })
  /** The order and the holding as the money's transaction makes them, with the customer's choice of start. */
  const sellFrom = async (sold: Product, profileId: string, validFrom: string) => {
    const sales = app.get(ProductSalesService)
    return f.onJih(async (tx) => {
      const order = await sales.createOrder(tx, {
        profileId,
        product: sold,
        staffId: null,
        updatedBy: null,
        now: new Date(),
        validFrom,
      })
      await sales.fulfil(tx, {
        orderId: order.orderId,
        lineId: order.lineId,
        terms: order.terms,
        actor: { kind: 'system', staffId: null },
        now: new Date(),
      })
      return order
    })
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = tenderFixtures(app, db)
    await f.completeCompany()
    comgateFake.reset()
    await request(server())
      .put(jih(`/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    await f.onJih(freeTheCourts)
  })

  beforeEach(() => {
    comgateFake.reset()
    moveTo(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await f.onJih((tx) =>
      tx.payment.updateMany({ where: { status: { in: ['created', 'pending'] } }, data: { status: 'cancelled' } }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the routes', () => {
    it('the dates are for those signed in, and at the desk for reception', async () => {
      await expectSignedIn(app, 'get', myDates(randomUUID()))
      await expectStaffProtected(app, 'get', deskDates(randomUUID()), { minRole: StaffRoleEnum.RECEPTION })
    })

    it('whitelists the query, takes only a real day', async () => {
      const sold = await choosable()
      const auth = getAuthHeader('test-customer-watch')
      const none = await request(server()).get(myDates(sold.id)).set(auth).expect(400)
      expect((none.body as { details: string[] }).details).toHaveLength(1)
      await request(server()).get(myDates(sold.id)).query({ validFrom: '2026-13-40' }).set(auth).expect(400)
      await request(server()).get(myDates(sold.id)).query({ validFrom: TODAY, extra: 1 }).set(auth).expect(400)
      const res = await request(server()).post(ORDERS).set(auth).send(buyBody(sold.id, 'next week')).expect(400)
      expect((res.body as { code: string }).code).toBe('VALIDATION_FAILED')
    })

    it('a customer sees no choice where it is off, or on a voucher; the desk on every pass and membership', async () => {
      const off = await f.mix8({ name: 'Bez volby' })
      const on = await choosable({ name: 'S volbou', startChoiceDays: 30 })
      const fixed = await f.mix8({ name: 'Do data', validityMonths: null, validUntilDate: fromLocalDate('2027-01-31') })
      const voucher = await f.voucher({ name: 'Poukaz volby' })
      const shop = (await request(server()).get(SHOP).set(getAuthHeader('test-customer-watch')).expect(200)).body as {
        id: string
        startChoice: unknown
      }[]
      const choiceOf = (rows: typeof shop, id: string) => rows.find((row) => row.id === id)?.startChoice
      expect(choiceOf(shop, off.id)).toBeNull()
      expect(choiceOf(shop, on.id)).toEqual({ earliest: TODAY, latest: '2026-12-10' })
      expect(choiceOf(shop, voucher.id)).toBeNull()
      const desk = (
        await request(server())
          .get(jih(`/${RECEPTION_PATH}/${SHOP_PATH}`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
      ).body as typeof shop
      expect(choiceOf(desk, off.id)).toEqual({ earliest: TODAY, latest: null })
      expect(choiceOf(desk, fixed.id)).toEqual({ earliest: TODAY, latest: '2027-01-31' })
      expect(choiceOf(desk, voucher.id)).toBeNull()
    })

    it('the dates answer from the server, and refuse as the sale would', async () => {
      const sold = await choosable({ validityMonths: 6 })
      const dates = (validFrom: string) =>
        request(server()).get(myDates(sold.id)).query({ validFrom }).set(getAuthHeader('test-customer-watch'))
      expect((await dates(IN_30_DAYS).expect(200)).body).toEqual({
        startsOn: IN_30_DAYS,
        endsOn: '2027-06-09',
        laterThanChosen: false,
      })
      expectRefused(await dates('2026-11-09'), 'VALID_FROM_IN_PAST')
      expectRefused(await dates(DAY_91), 'VALID_FROM_TOO_FAR', [DAY_90])
      const off = await f.mix8()
      expectRefused(
        await request(server())
          .get(myDates(off.id))
          .query({ validFrom: TODAY })
          .set(getAuthHeader('test-customer-watch')),
        'VALID_FROM_NOT_ALLOWED',
      )
    })
  })

  describe('online, each refusal', () => {
    const orders = () => f.onJih((tx) => tx.order.count({ where: { customerProfileId: WATCH } }))

    it('the setting off: refused, nothing written', async () => {
      const before = await orders()
      expectRefused(await buy((await f.mix8()).id, IN_30_DAYS), 'VALID_FROM_NOT_ALLOWED')
      expect(await orders()).toBe(before)
    })

    it('a voucher, whatever its settings', async () => {
      expectRefused(await buy((await f.voucher()).id, TODAY), 'VALID_FROM_NOT_ALLOWED')
    })

    it('in the past, by the centre’s calendar: just after midnight there, yesterday has gone', async () => {
      const sold = await choosable()
      expectRefused(await buy(sold.id, '2026-11-09'), 'VALID_FROM_IN_PAST')
      // 00:30 on the 11th at jih, still the 10th in UTC.
      moveTo('2026-11-10T23:30:00.000Z')
      expectRefused(await buy(sold.id, TODAY), 'VALID_FROM_IN_PAST')
      await started(sold.id, '2026-11-11')
    })

    it('beyond the setting: one day past is refused, the last day goes through', async () => {
      const sold = await choosable()
      expectRefused(await buy(sold.id, DAY_91), 'VALID_FROM_TOO_FAR', [DAY_90])
      await started(sold.id, DAY_90)
    })

    it('no chosen day where it is allowed: from today, as ever', async () => {
      const sold = await choosable()
      const { paymentId, transId, payment } = await started(sold.id)
      expect((payment.checkoutSnapshot as { soldTerms: { validFrom: unknown } }).soldTerms.validFrom).toBeNull()
      comgateFake.pay(transId)
      await refresh(paymentId)
      const pass = await f.onJih((tx) =>
        tx.pass.findFirstOrThrow({ where: { orderLine: { orderId: payment.parts[0]?.orderId ?? '' } } }),
      )
      expect(toLocalDate(pass.validFrom)).toBe(TODAY)
    })
  })

  describe('online, what it issues', () => {
    it('a pass: frozen in the snapshot, issued at PAID from that day, its end counted from it', async () => {
      const sold = await choosable({ validityMonths: 6 })
      const { paymentId, transId, payment } = await started(sold.id, IN_30_DAYS)
      expect((payment.checkoutSnapshot as { soldTerms: { validFrom: string } }).soldTerms.validFrom).toBe(IN_30_DAYS)
      comgateFake.pay(transId)
      expect((await refresh(paymentId)).outcome).toBe('paid')
      const passId = await passIdOf(paymentId)
      const pass = (await holdings()).passes.find(({ id }) => id === passId)
      expect(pass).toEqual(
        expect.objectContaining({ validFrom: IN_30_DAYS, validUntil: '2027-06-09', state: 'upcoming' }),
      )
    })

    it('an edit while at the gateway changes nothing: the setting off and shorter, it is delivered as chosen', async () => {
      const sold = await choosable({ validityMonths: 6 })
      const { paymentId, transId } = await started(sold.id, IN_30_DAYS)
      await f.onJih((tx) =>
        tx.product.update({ where: { id: sold.id }, data: { startChoice: false, validityMonths: 1 } }),
      )
      comgateFake.pay(transId)
      await refresh(paymentId)
      const id = await passIdOf(paymentId)
      const pass = await f.onJih((tx) => tx.pass.findUniqueOrThrow({ where: { id } }))
      expect([toLocalDate(pass.validFrom), pass.validUntil && toLocalDate(pass.validUntil)]).toEqual([
        IN_30_DAYS,
        '2027-06-09',
      ])
    })

    it('PAID arriving after the chosen day still fulfils, from that day; the end counts from it, not from PAID', async () => {
      const sold = await choosable({ validityMonths: 6 })
      const chosen = '2026-11-12'
      const { paymentId, transId } = await started(sold.id, chosen)
      comgateFake.pay(transId)
      moveTo('2026-11-20T09:00:00.000Z')
      expect((await refresh(paymentId)).outcome).toBe('paid')
      const passId = await passIdOf(paymentId)
      const pass = (await holdings()).passes.find(({ id }) => id === passId)
      expect(pass).toEqual(expect.objectContaining({ validFrom: chosen, validUntil: '2027-05-11', state: 'usable' }))
    })

    it('a replay with the same id answers the first purchase, whatever day it names now', async () => {
      const sold = await choosable()
      const clientRequestId = randomUUID()
      const first = await request(server())
        .post(ORDERS)
        .set(getAuthHeader('test-customer-watch'))
        .send(buyBody(sold.id, IN_30_DAYS, clientRequestId))
        .expect(201)
      const second = await request(server())
        .post(ORDERS)
        .set(getAuthHeader('test-customer-watch'))
        .send(buyBody(sold.id, '2026-12-25', clientRequestId))
        .expect(201)
      const { paymentId } = first.body as { paymentId: string }
      expect((second.body as { paymentId: string }).paymentId).toBe(paymentId)
      const { checkoutSnapshot } = await paymentOf(paymentId)
      expect((checkoutSnapshot as { soldTerms: { validFrom: string } }).soldTerms.validFrom).toBe(IN_30_DAYS)
    })

    it('a replay after the day is refused by nothing: an answer, not a new sale', async () => {
      const sold = await choosable()
      const clientRequestId = randomUUID()
      const body = buyBody(sold.id, '2026-11-11', clientRequestId)
      const auth = getAuthHeader('test-customer-watch')
      const first = await request(server()).post(ORDERS).set(auth).send(body).expect(201)
      moveTo('2026-11-20T09:00:00.000Z')
      const second = await request(server()).post(ORDERS).set(auth).send(body).expect(201)
      expect((second.body as { paymentId: string }).paymentId).toBe((first.body as { paymentId: string }).paymentId)
    })

    it('whole by credit: issued on the spot from the chosen day', async () => {
      const profile = PEOPLE_IDS.jihTrusted
      const sold = await choosable({ validityMonths: 6 })
      await f.onJih((tx) => plantCredit(tx, profile, sold.priceMinor * 2, new Date(NOW)))
      const res = await request(server())
        .post(ORDERS)
        .set(getAuthHeader('test-customer-trusted'))
        .send({ ...buyBody(sold.id, IN_30_DAYS), credit: { expectedMinor: sold.priceMinor } })
      expect({ status: res.status, fulfilled: (res.body as { fulfilled: boolean }).fulfilled }).toEqual({
        status: 201,
        fulfilled: true,
      })
      const pass = await passOfProduct(profile, sold.id)
      expect([toLocalDate(pass.validFrom), pass.validUntil && toLocalDate(pass.validUntil)]).toEqual([
        IN_30_DAYS,
        '2027-06-09',
      ])
    })

    it('a membership: the chosen day, its group row and free time from it', async () => {
      const profile = await freshProfile()
      const groupId = await f.membershipGroup()
      const sold = await f.membership({
        grantsGroupId: groupId,
        periodMonths: 1,
        startChoice: true,
        freeTimeActivityId: CATALOGUE_IDS.activities.squash,
        freeMinutesPerPeriod: 120,
      })
      const { lineId } = await sellFrom(sold, profile, IN_30_DAYS)
      const rows = await f.onJih(async (tx) => {
        const membership = await tx.membership.findFirstOrThrow({ where: { orderLineId: lineId } })
        return {
          membership,
          group: await tx.customerGroupMembership.findFirstOrThrow({ where: { membershipId: membership.id } }),
          pass: await tx.pass.findFirstOrThrow({ where: { membershipId: membership.id } }),
        }
      })
      expect({
        startsOn: toLocalDate(rows.membership.startsOn),
        endsOn: toLocalDate(rows.membership.endsOn),
        groupFrom: toLocalDate(rows.group.validFrom),
        groupUntil: rows.group.validUntil && toLocalDate(rows.group.validUntil),
        passFrom: toLocalDate(rows.pass.validFrom),
      }).toEqual({
        startsOn: IN_30_DAYS,
        endsOn: '2027-01-09',
        groupFrom: IN_30_DAYS,
        groupUntil: '2027-01-09',
        passFrom: IN_30_DAYS,
      })
    })

    it('a membership chosen inside the running one starts the day after it, and the dates say so', async () => {
      const profile = await freshProfile()
      const sold = await f.membership({ periodMonths: 3, startChoice: true })
      await f.sell(sold, profile)
      // The running one is 10 November to 9 February.
      const { lineId } = await sellFrom(sold, profile, IN_30_DAYS)
      const next = await f.onJih((tx) => tx.membership.findFirstOrThrow({ where: { orderLineId: lineId } }))
      expect(toLocalDate(next.startsOn)).toBe('2027-02-10')

      const buyer = await freshProfile()
      await f.sell(sold, buyer)
      const shown = await request(server())
        .get(deskDates(sold.id))
        .query({ validFrom: IN_30_DAYS, customerId: buyer })
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(shown.body).toEqual({ startsOn: '2027-02-10', endsOn: '2027-05-09', laterThanChosen: true })
    })

    it('a chosen day later than the running one’s end leaves a gap and overlaps nothing', async () => {
      const profile = await freshProfile()
      const sold = await f.membership({ periodMonths: 1, startChoice: true })
      await f.sell(sold, profile)
      const { lineId } = await sellFrom(sold, profile, '2027-01-20')
      const next = await f.onJih((tx) => tx.membership.findFirstOrThrow({ where: { orderLineId: lineId } }))
      expect(toLocalDate(next.startsOn)).toBe('2027-01-20')
    })
  })

  describe('at the desk', () => {
    it('always offered, with no customer limit; never backdated; never past a fixed end; never on a voucher', async () => {
      const off = await f.mix8({ validityMonths: 6 })
      const far = '2027-10-10'
      const sold = await sell(off, far, await freshProfile()).expect(201)
      expect((sold.body as { pass: { validFrom: string; validUntil: string; state: string } }).pass).toEqual(
        expect.objectContaining({ validFrom: far, validUntil: '2028-04-09', state: 'upcoming' }),
      )
      expectRefused(await sell(off, '2026-11-09'), 'VALID_FROM_IN_PAST')
      const fixed = await f.mix8({ validityMonths: null, validUntilDate: fromLocalDate('2027-01-31') })
      expectRefused(await sell(fixed, '2027-02-01'), 'VALID_FROM_AFTER_END', ['2027-01-31'])
      const upToTheEnd = await sell(fixed, '2027-01-31', await freshProfile()).expect(201)
      expect((upToTheEnd.body as { pass: { validFrom: string; validUntil: string } }).pass).toEqual(
        expect.objectContaining({ validFrom: '2027-01-31', validUntil: '2027-01-31' }),
      )
      expectRefused(await sell(await f.voucher(), TODAY), 'VALID_FROM_NOT_ALLOWED')
    })

    it('a repeat answers the first sale', async () => {
      const off = await f.mix8()
      const profile = await freshProfile()
      const clientRequestId = randomUUID()
      const body = (validFrom: string) => ({
        clientRequestId,
        customerId: profile,
        productId: off.id,
        tenders: [{ tender: 'cash', amountMinor: off.priceMinor }],
        validFrom,
      })
      const auth = getAuthHeader('test-reception')
      const first = await request(server()).post(SALES).set(auth).send(body(IN_30_DAYS)).expect(201)
      const second = await request(server()).post(SALES).set(auth).send(body('2026-12-25')).expect(201)
      expect((second.body as { pass: { id: string; validFrom: string } }).pass).toEqual(
        expect.objectContaining({ id: (first.body as { pass: { id: string } }).pass.id, validFrom: IN_30_DAYS }),
      )
    })
  })

  describe('before the start', () => {
    const START = '2026-11-11'

    it("the desk refuses a visit before the day by the centre's calendar, and takes it on the day", async () => {
      const activityId = await f.onJih(async (tx) => {
        const row = await tx.activity.create({
          data: {
            centreId: JIH,
            name: `Sauna ${randomUUID().slice(0, 6)}`,
            sortOrder: 90,
            slotMinutes: 30,
            minMinutes: 30,
            maxMinutes: 60,
            offeredMinutes: [30],
            horizonDays: 14,
            bookable: false,
          },
          select: { id: true },
        })
        return row.id
      })
      const sauna = await f.onJih((tx) =>
        tx.product.create({
          data: {
            centreId: JIH,
            updatedBy: 'seed',
            soldOnline: true,
            soldAtDesk: true,
            kind: 'pass',
            name: 'Sauna později',
            priceMinor: 30_000,
            vatRateBp: 2100,
            validityMonths: 6,
            items: { create: [{ activityId, uses: 3, minutesPerUse: 30 }] },
          },
        }),
      )
      const res = await sell(sauna, START, await freshProfile()).expect(201)
      const { id: passId, allowances } = (res.body as { pass: { id: string; allowances: { id: string }[] } }).pass
      const draw = () =>
        request(server())
          .post(jih(`/${RECEPTION_PASSES_PATH}/${passId}/${DRAW_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({ allowanceId: allowances[0]?.id, uses: 1, clientRequestId: randomUUID() })
      expectRefused(await draw(), 'PASS_NOT_APPLICABLE')
      // 23:59 on the 10th there: still the day before.
      moveTo('2026-11-10T22:59:00.000Z')
      expectRefused(await draw(), 'PASS_NOT_APPLICABLE')
      // 00:01 on the 11th there, the 10th by UTC.
      moveTo('2026-11-10T23:01:00.000Z')
      expect((await draw().expect(200)).body).toEqual(expect.objectContaining({ state: 'usable' }))
    })

    it('a membership’s member price goes by the date of play, not the purchase', async () => {
      const sold = await f.membership({
        grantsGroupId: PRICING_IDS.groups.clenove,
        periodMonths: 1,
        startChoice: true,
        horizonDays: 60,
      })
      const priced = async (date: string): Promise<number> => {
        const { resourceIds, ...slot } = squashAt(1, date, '19:00')
        const res = await request(server())
          .post(centreUrl('jih', `/${BOOKING_PATH}/${PRICE_PATH}`))
          .set(getAuthHeader('test-customer-blocked'))
          .send({ ...slot, resourceId: resourceIds[0], addOns: [] })
        expect(res.status).toBe(200)
        return (res.body as { totalMinor: number }).totalMinor
      }
      const dayBefore = '2026-11-18'
      const startDay = '2026-11-19'
      const plainBefore = await priced(dayBefore)
      const plainOnStart = await priced(startDay)
      await sellFrom(sold, BLOCKED, startDay)

      // Play before the start stays at the plain price; play from that day on is the member's.
      expect(await priced(dayBefore)).toBe(plainBefore)
      expect(await priced(startDay)).toBeLessThan(plainOnStart)
      moveTo('2026-11-19T09:00:00.000Z')
      expect(await priced(startDay)).toBeLessThan(plainOnStart)
    })

    it('the horizon: a membership counts with its dates from the sale, started or not, until it is over', async () => {
      const profile = await freshProfile()
      const horizons = () =>
        f.onJih((tx) => app.get(HoldingsService).membershipHorizons(tx as never, profile, toLocalDateOfClock()))
      const toLocalDateOfClock = () => new Date(clock).toISOString().slice(0, 10)
      const later = await f.membership({ periodMonths: 1, startChoice: true, horizonDays: 21 })
      await sellFrom(later, profile, IN_30_DAYS)
      const row = { horizonDays: 21, startsOn: IN_30_DAYS, endsOn: '2027-01-09' }
      expect(await horizons()).toEqual([row])
      moveTo('2026-12-10T09:00:00.000Z')
      expect(await horizons()).toEqual([row])
      moveTo('2027-01-10T09:00:00.000Z')
      expect(await horizons()).toEqual([])
    })

    it('a void before the start gives everything back and revokes the group row', async () => {
      const profile = await freshProfile()
      const sold = await f.mix8({ validityMonths: 6 })
      const res = await sell(sold, IN_30_DAYS, profile).expect(201)
      const { id: passId, refundable } = (res.body as { pass: { id: string; refundable: boolean } }).pass
      expect(refundable).toBe(true)
      const voidUrl = (kind: string, id: string) => jih(`/${RECEPTION_PATH}/${kind}/${id}/void`)
      const auth = getAuthHeader('test-reception-refund')
      const shown = await request(server())
        .get(`${voidUrl('passes', passId)}/preview`)
        .set(auth)
        .expect(200)
      expect((shown.body as { refundableMinor: number }).refundableMinor).toBe(sold.priceMinor)
      const choice = { target: 'original_method', reason: 'customer_request' }
      await request(server())
        .post(voidUrl('passes', passId))
        .set(auth)
        .send({ ...choice, clientRequestId: randomUUID() })
        .expect(200)
      const pass = await passOfProduct(profile, sold.id)
      expect(pass.voidedAt).not.toBeNull()
      expect((await f.onJih((tx) => app.get(LedgerService).passBalances(tx as never, [passId]))).get(passId) ?? 0).toBe(
        0,
      )

      const member = await f.membership({ periodMonths: 1 })
      const sale = await sell(member, IN_30_DAYS, profile).expect(201)
      const membershipId = (sale.body as { membership: { id: string } }).membership.id
      const preview = await request(server())
        .get(`${voidUrl('memberships', membershipId)}/preview`)
        .query({ amountMinor: member.priceMinor })
        .set(auth)
        .expect(200)
      expect((preview.body as { refundableMinor: number }).refundableMinor).toBe(member.priceMinor)
      await request(server())
        .post(voidUrl('memberships', membershipId))
        .set(auth)
        .send({ ...choice, clientRequestId: randomUUID(), amountMinor: member.priceMinor })
        .expect(200)
      const row = await f.onJih((tx) => tx.customerGroupMembership.findFirstOrThrow({ where: { membershipId } }))
      expect(row.revokedAt).not.toBeNull()
    })

    it('a merge carries the day: the survivor’s pass still waits for it', async () => {
      const survivor = await freshProfile()
      const duplicate = await freshProfile()
      const sold = await f.mix8({ validityMonths: 6 })
      const res = await sell(sold, IN_30_DAYS, duplicate).expect(201)
      const passId = (res.body as { pass: { id: string } }).pass.id
      await request(server())
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${MERGE_PATH.replace(`:${CUSTOMER_PARAM}`, survivor)}`))
        .set(getAuthHeader('test-reception'))
        .send({ duplicateId: duplicate })
        .expect(200)
      const held = (
        await request(server())
          .get(jih(`/${RECEPTION_PATH}/customers/${survivor}/holdings`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
      ).body as HoldingsDto
      expect(held.passes.find(({ id }) => id === passId)).toEqual(
        expect.objectContaining({ validFrom: IN_30_DAYS, validUntil: '2027-06-09', state: 'upcoming' }),
      )
    })

    it('the customer’s data copy carries the day', async () => {
      const profile = await freshProfile()
      const sold = await f.mix8({ validityMonths: 6 })
      await sell(sold, IN_30_DAYS, profile).expect(201)
      const copy = await f.onJih((tx) =>
        new ProductsPersonalData().export(
          tx as never,
          {
            profileIds: [profile],
            timezone: 'Europe/Prague',
            now: new Date(),
          } as never,
        ),
      )
      expect(copy.passes).toEqual([expect.objectContaining({ validFrom: IN_30_DAYS, validUntil: '2027-06-09' })])
    })

    it('an erasure keeps the day, and an upcoming pass with value blocks it as a usable one does', async () => {
      const profile = await freshProfile()
      const sold = await f.mix8({ validityMonths: 6 })
      await sell(sold, IN_30_DAYS, profile).expect(201)
      const blockers = await f.onJih((tx) =>
        new ProductsPersonalData().blockers(
          tx as never,
          {
            profileIds: [profile],
            timezone: 'Europe/Prague',
            now: new Date(),
          } as never,
        ),
      )
      expect(blockers).toEqual([{ blocker: 'pass', count: sold.priceMinor }])
    })
  })

  describe('a court goes by its date of play', () => {
    /** Friday 20 November; the pass starts on 1 December. */
    const BOOKED_ON = '2026-11-20T09:00:00.000Z'
    const START = '2026-12-01'
    const INSIDE = '2026-12-03'
    const BEFORE = '2026-11-30'
    const CUSTOMER = PEOPLE_IDS.jihCustomer
    const SQUASH = CATALOGUE_IDS.activities.squash
    const playedOn = (date: string) => f.as('test-customer', jihAt(date, '10:00').toISOString())
    const offered = async (date: string): Promise<string[]> => {
      const { checkout } = (
        await playedOn(date)
          .price([{ n: 1 }])
          .expect(200)
      ).body as PriceBody
      return checkout.passOffers.map(({ passId }) => passId)
    }
    const soldPass = async (data: Partial<Product> = {}, from: string | undefined = START): Promise<string> => {
      const res = await sell(await f.mix8({ validityMonths: 6, ...data }), from, CUSTOMER).expect(201)
      return (res.body as { pass: { id: string } }).pass.id
    }
    /** A pass of one Squash use, so a second court is left for the gateway. */
    const oneUsePass = async (): Promise<string> => {
      const product = await f.onJih((tx) =>
        tx.product.create({
          data: {
            centreId: JIH,
            updatedBy: 'seed',
            soldOnline: true,
            soldAtDesk: true,
            kind: 'pass',
            name: 'Squash 1×',
            priceMinor: 30_000,
            vatRateBp: 2100,
            validityMonths: 6,
            items: { create: [{ activityId: SQUASH, uses: 1, minutesPerUse: 60 }] },
          },
        }),
      )
      const res = await sell(product, START, CUSTOMER).expect(201)
      return (res.body as { pass: { id: string } }).pass.id
    }
    const usesLeft = (passId: string) =>
      f.onJih(async (tx) => {
        const { usesGranted, uses } = await tx.passAllowance.findFirstOrThrow({
          where: { passId, activityId: SQUASH },
          select: { usesGranted: true, uses: { select: { delta: true } } },
        })
        return uses.reduce((sum, use) => sum + use.delta, usesGranted)
      })
    const stateOf = async (passId: string) =>
      (await holdings('test-customer')).passes.find(({ id }) => id === passId)?.state
    const bookingUrl = (id: string, path: string) => jih(`/${RECEPTION_PATH}/${BOOKINGS_PATH}/${id}/${path}`)
    const asStaff = getAuthHeader('test-reception')
    const options = async (bookingId: string): Promise<string[]> => {
      const res = await request(server()).get(bookingUrl(bookingId, PASS_OPTIONS_PATH)).set(asStaff).expect(200)
      return (res.body as { passId: string }[]).map(({ passId }) => passId)
    }
    const applyAtDesk = (bookingId: string, passId: string) =>
      request(server()).post(bookingUrl(bookingId, PASS_PATH)).set(asStaff).send({ passId, expectedUses: 1 })
    /** A court on pay later, as a customer books it. */
    const unpaidCourt = async (date: string, n = 1): Promise<string> => {
      const { res, bookingIds } = await playedOn(date).checkout([{ n }], {}, 'pay_later')
      expect(res.status).toBe(200)
      return bookingIds[0] ?? ''
    }
    const expectConfirmRefused = async (date: string, passId: string) => {
      const buyer = playedOn(date)
      const priced = (await buyer.price([{ n: 2 }]).expect(200)).body as PriceBody
      const held = await buyer.hold([{ n: 2 }])
      const refused = await buyer.confirm(held.orderId, {
        remainder: 'none',
        expectedFingerprint: priced.fingerprint,
        expectedRemainderMinor: 0,
        pass: { passId, expectedUses: 1 },
      })
      expectRefused(refused, 'PASS_NOT_APPLICABLE')
    }

    beforeEach(() => {
      moveTo(BOOKED_ON)
    })

    afterEach(async () => {
      await f.onJih(freeTheCourts)
    })

    it('offers the pass for a court from its start on, booked before it; the day before, it refuses', async () => {
      const passId = await soldPass()
      expect(await stateOf(passId)).toBe('upcoming')

      expect(await offered(START)).toContain(passId)
      expect(await offered(INSIDE)).toContain(passId)
      await playedOn(INSIDE)
        .price([{ n: 1 }], { passId })
        .expect(200)

      expect(await offered(BEFORE)).not.toContain(passId)
      expectRefused(await playedOn(BEFORE).price([{ n: 1 }], { passId }), 'PASS_NOT_APPLICABLE')
    })

    it('confirm: draws for 3 December on 20 November; refused for 30 November, nothing drawn', async () => {
      const passId = await soldPass()
      const { res, bookingIds } = await playedOn(INSIDE).checkout([{ n: 1 }], { passId }, 'none')
      expect({
        status: res.status,
        booking: (res.body as { bookings: { status: string }[] }).bookings[0]?.status,
      }).toEqual({ status: 200, booking: 'confirmed_paid' })
      expect(await usesLeft(passId)).toBe(4)
      // Nothing about the holding changes: it still reads upcoming, a use and all.
      expect(await stateOf(passId)).toBe('upcoming')
      expect(await f.onJih((tx) => tx.passUse.count({ where: { bookingId: bookingIds[0] ?? '', delta: -1 } }))).toBe(1)

      await expectConfirmRefused(BEFORE, passId)
      expect(await usesLeft(passId)).toBe(4)
    })

    it('the end date reads the same: its last day draws, the day after refuses, whenever it is asked', async () => {
      const lastDay = INSIDE
      const passId = await soldPass({ validityMonths: null, validUntilDate: fromLocalDate(lastDay) }, TODAY_OF_SALE)
      expect(await offered(lastDay)).toContain(passId)
      expect(await offered('2026-12-04')).not.toContain(passId)
      const booking = await unpaidCourt(lastDay)

      // Paid at the desk after the pass ended: the court was played inside it.
      moveTo('2026-12-05T09:00:00.000Z')
      expect(await options(booking)).toContain(passId)
    })

    it('/pay: reserves and draws at PAID before the start; refused for the day before', async () => {
      const passId = await oneUsePass()
      const buyer = playedOn(INSIDE)
      const courts = [{ n: 1 }, { n: 2 }]
      const payUrl = (orderId: string) => jih(`/${PAY_ORDERS_PATH}/${orderId}/${ORDER_PAY_PATH}`)
      const auth = getAuthHeader('test-customer')
      const priced = (await buyer.price(courts, { passId }).expect(200)).body as PriceBody
      const held = await buyer.hold(courts)
      const res = await request(server())
        .post(payUrl(held.orderId))
        .set(auth)
        .send({
          addOns: [],
          acceptTermsVersion: null,
          channel: 'all',
          expectedFingerprint: priced.fingerprint,
          pass: { passId, expectedUses: 1 },
          expectedRemainderMinor: priced.remainderMinor,
        })
      expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
      const { paymentId } = res.body as { paymentId: string }
      const payment = await paymentOf(paymentId)
      expect(payment.reservedUses).toBe(1)
      comgateFake.pay(payment.providerTransactionId ?? '')
      expect((await refresh(paymentId, 'test-customer')).outcome).toBe('paid')
      expect(await usesLeft(passId)).toBe(0)

      const second = await oneUsePass()
      const early = playedOn(BEFORE)
      const plain = (await early.price(courts).expect(200)).body as PriceBody
      const heldEarly = await early.hold(courts)
      const refused = await request(server())
        .post(payUrl(heldEarly.orderId))
        .set(auth)
        .send({
          addOns: [],
          acceptTermsVersion: null,
          channel: 'all',
          expectedFingerprint: plain.fingerprint,
          pass: { passId: second, expectedUses: 1 },
          expectedRemainderMinor: 0,
        })
      expectRefused(refused, 'PASS_NOT_APPLICABLE')
      expect(await usesLeft(second)).toBe(1)
    })

    it('the desk tile: offered and drawn for a court from the start on; neither for one before it', async () => {
      const passId = await soldPass()
      const inside = await unpaidCourt(INSIDE)
      expect(await options(inside)).toContain(passId)
      await applyAtDesk(inside, passId).expect(200)
      expect(await usesLeft(passId)).toBe(4)

      const before = await unpaidCourt(BEFORE, 2)
      expect(await options(before)).not.toContain(passId)
      expectRefused(await applyAtDesk(before, passId), 'PASS_NOT_APPLICABLE')
      expect(await usesLeft(passId)).toBe(4)
    })

    it('a move past the window keeps V8: the use comes back and the booking owes', async () => {
      const passId = await soldPass()
      const { bookingIds } = await playedOn(INSIDE).checkout([{ n: 1 }], { passId }, 'none')
      const id = bookingIds[0] ?? ''
      const moveTarget = (date: string) => ({ resourceId: court(1), startsAt: jihAt(date, '10:00').toISOString() })
      const previewOf = async (date: string) =>
        (
          await request(server())
            .post(bookingUrl(id, MOVE_PREVIEW_PATH))
            .set(asStaff)
            .send(moveTarget(date))
            .expect(200)
        ).body as { fingerprint: string; passAfterMove: { uses: number } | null; outstandingAfterMinor: number }
      const moved = async (date: string, fingerprint: string) => {
        const { version } = (
          await request(server())
            .get(jih(`/${RECEPTION_PATH}/${BOOKINGS_PATH}/${id}`))
            .set(asStaff)
        ).body as { version: number }
        const res = await request(server())
          .post(bookingUrl(id, MOVE_PATH))
          .set(asStaff)
          .send({ ...moveTarget(date), expectedFingerprint: fingerprint, expectedVersion: version })
          .expect(200)
        return res.body as { status: string; passUse: unknown; payment: { outstandingMinor: number } }
      }

      const staying = await previewOf('2026-12-04')
      expect(staying.passAfterMove).toEqual(expect.objectContaining({ uses: 1 }))

      const leaving = await previewOf(BEFORE)
      expect(leaving.passAfterMove).toBeNull()
      expect(leaving.outstandingAfterMinor).toBeGreaterThan(0)
      const after = await moved(BEFORE, leaving.fingerprint)
      expect(after.passUse).toBeNull()
      expect(after.status).toBe('confirmed_unpaid')
      expect(after.payment.outstandingMinor).toBe(leaving.outstandingAfterMinor)
      expect(await usesLeft(passId)).toBe(5)
    })

    it('a use on a court not yet played refuses a void of a pass that has not started', async () => {
      const passId = await soldPass()
      await playedOn(INSIDE).checkout([{ n: 1 }], { passId }, 'none')
      const res = await request(server())
        .get(jih(`/${RECEPTION_PATH}/passes/${passId}/void/preview`))
        .set(getAuthHeader('test-reception-refund'))
      expectRefused(res, 'PASS_HAS_UPCOMING_USES')
    })

    it('a voucher goes by today as ever, whatever day the court is played', async () => {
      const code = 'GGGG-HHHH-JJJJ-0001'
      const voucher = await f.voucher({ validUntilDate: fromLocalDate('2026-11-25') })
      await f.voucherOf(voucher, CUSTOMER, code)
      const res = await playedOn(INSIDE)
        .price([{ n: 1 }], { voucherCode: code })
        .expect(200)
      expect((res.body as PriceBody).voucher?.availableMinor).toBe(100_000)

      moveTo('2026-11-26T09:00:00.000Z')
      expectRefused(await playedOn(INSIDE).price([{ n: 1 }], { voucherCode: code }), 'CODE_EXPIRED')
    })

    it('a membership’s free-time pass: the same, also for a period renewed early', async () => {
      const product = await f.membership({
        periodMonths: 1,
        startChoice: true,
        freeTimeActivityId: SQUASH,
        freeMinutesPerPeriod: 120,
      })
      const freePass = async (startsOn: string) =>
        f.onJih(async (tx) => {
          const { id } = await tx.pass.findFirstOrThrow({
            where: {
              holderProfileId: CUSTOMER,
              membership: { productId: product.id },
              validFrom: fromLocalDate(startsOn),
            },
            select: { id: true },
          })
          return id
        })
      await sell(product, START, CUSTOMER).expect(201)
      const first = await freePass(START)
      expect(await stateOf(first)).toBe('upcoming')
      expect(await offered(INSIDE)).toContain(first)
      expect(await offered(BEFORE)).not.toContain(first)
      const { res } = await playedOn(INSIDE).checkout([{ n: 1 }], { passId: first }, 'none')
      expect(res.status).toBe(200)
      expect(await usesLeft(first)).toBeLessThan(4)

      // Bought again: it starts the day after the first ends, and its free time covers courts from then on.
      await sell(product, undefined, CUSTOMER).expect(201)
      const renewed = await freePass('2027-01-01')
      expect(await offered('2027-01-02')).toContain(renewed)
      expect(await offered('2027-01-02')).not.toContain(first)
      expect(await offered('2026-12-31')).not.toContain(renewed)
    })
  })

  describe('the setting', () => {
    const patch = (id: string, body: object, identity: TestUsername = 'test-centre-admin') =>
      request(server()).patch(product(id)).set(getAuthHeader(identity)).send(body)

    it('off and 90 by default; a pass and a membership take it, audited', async () => {
      const sold = await f.mix8()
      expect(sold).toEqual(expect.objectContaining({ startChoice: false, startChoiceDays: 90 }))
      const res = await patch(sold.id, { startChoice: true, startChoiceDays: 30 }).expect(200)
      expect(res.body).toEqual(expect.objectContaining({ startChoice: true, startChoiceDays: 30 }))
      const audit = await f.onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'Product', entityId: sold.id },
          orderBy: { id: 'desc' },
        }),
      )
      expect(audit.newValues).toEqual(expect.objectContaining({ startChoice: true, startChoiceDays: 30 }))
      const member = await f.membership()
      await patch(member.id, { startChoice: true }).expect(200)
    })

    it('reception cannot change it', async () => {
      const sold = await f.mix8()
      const res = await patch(sold.id, { startChoice: true }, 'test-reception')
      expect(res.status).toBeGreaterThanOrEqual(403)
    })

    it.each([[0], [366], [1.5]])('%d days is refused', async (startChoiceDays) => {
      await patch((await f.mix8()).id, { startChoiceDays }).expect(400)
    })

    it('a voucher takes neither', async () => {
      const voucher = await f.voucher()
      for (const body of [{ startChoice: true }, { startChoiceDays: 10 }]) {
        const res = await patch(voucher.id, body).expect(400)
        expect((res.body as { code: string }).code).toBe('PRODUCT_INVALID')
      }
    })

    it('a fixed end can’t have it on, and setting one turns it off', async () => {
      const fixed = await f.mix8({ validityMonths: null, validUntilDate: fromLocalDate('2027-01-31') })
      const refused = await patch(fixed.id, { startChoice: true }).expect(400)
      expect((refused.body as { code: string }).code).toBe('PRODUCT_INVALID')

      const open = await f.mix8({ startChoice: true })
      const res = await patch(open.id, { validUntilDate: '2027-01-31' }).expect(200)
      expect(res.body).toEqual(expect.objectContaining({ startChoice: false, validityMonths: null }))
      const both = await patch(open.id, { validUntilDate: '2027-01-31', startChoice: true }).expect(400)
      expect((both.body as { code: string }).code).toBe('PRODUCT_INVALID')
    })

    it('the CHECK holds it where the service would not be asked', async () => {
      await expect(f.voucher({ startChoice: true })).rejects.toThrow()
      await expect(
        f.mix8({ startChoice: true, validityMonths: null, validUntilDate: fromLocalDate('2027-01-31') }),
      ).rejects.toThrow()
      await expect(f.mix8({ startChoiceDays: 366 })).rejects.toThrow()
    })
  })
})
