import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Product } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BOOKING_PATH, PRICE_PATH } from '../../src/booking/config'
import { fromLocalDate, toLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_PARAM, MERGE_PATH } from '../../src/customer-desk/config'
import {
  ME_PATH,
  MY_PAYMENTS_PATH,
  MY_PRODUCT_ORDERS_PATH,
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
import { startedSpans } from '../../src/products/memberships/membership-dates'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { jih, NOW, TODAY } from '../products/code-fixtures'
import { tenderFixtures } from '../products/tender-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH, squashAt } from '../utils/my-bookings.utils'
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
    const ON_START = '2026-11-11T09:00:00.000Z'

    it('offers no draw, and refuses one, for a date of play inside it; on the day it does', async () => {
      const sold = await f.mix8({ startChoice: true, validityMonths: 6 })
      await sellFrom(sold, WATCH, START)
      const pass = await passOfProduct(WATCH, sold.id)
      const buyer = f.as('test-customer-watch')
      const offers = async () =>
        ((await buyer.price([{ n: 1 }]).expect(200)).body as { checkout: { passOffers: { passId: string }[] } })
          .checkout.passOffers

      expect((await offers()).map(({ passId }) => passId)).not.toContain(pass.id)
      const refused = await buyer.price([{ n: 1 }], { passId: pass.id })
      expectRefused(refused, 'PASS_NOT_APPLICABLE')

      moveTo(ON_START)
      expect((await offers()).map(({ passId }) => passId)).toContain(pass.id)
      await buyer.price([{ n: 1 }], { passId: pass.id }).expect(200)
    })

    it('the desk refuses a visit before the day, and takes it on the day', async () => {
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
      moveTo(ON_START)
      expect((await draw().expect(200)).body).toEqual(expect.objectContaining({ state: 'usable' }))
    })

    it('a membership’s member price and horizon begin on the start day, not at purchase', async () => {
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

    it('the horizon: a start after a gap adds nothing until it comes; a period that follows without a gap does', async () => {
      const profile = await freshProfile()
      const horizons = () =>
        f.onJih((tx) => app.get(HoldingsService).membershipHorizons(tx as never, profile, toLocalDateOfClock()))
      const toLocalDateOfClock = () => new Date(clock).toISOString().slice(0, 10)
      const later = await f.membership({ periodMonths: 1, startChoice: true, horizonDays: 21 })
      await sellFrom(later, profile, IN_30_DAYS)
      expect(await horizons()).toEqual([])
      moveTo('2026-12-10T09:00:00.000Z')
      expect(await horizons()).toEqual([{ horizonDays: 21, endsOn: '2027-01-09' }])

      const span = (groupId: string, startsOn: string, endsOn: string) => ({ groupId, startsOn, endsOn })
      const running = span('a', '2026-11-01', '2026-11-30')
      const follows = span('a', '2026-12-01', '2026-12-31')
      const afterGap = span('a', '2027-02-01', '2027-02-28')
      const otherGroup = span('b', '2026-12-01', '2026-12-31')
      expect(startedSpans([afterGap, follows, otherGroup, running], '2026-11-10')).toEqual([running, follows])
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
