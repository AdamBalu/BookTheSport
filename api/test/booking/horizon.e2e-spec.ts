import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { effectiveLastDate, withinHorizon } from '../../src/booking/availability/booking-horizon'
import {
  ACTIVITIES_PATH,
  BOOKING_PATH,
  BOOKINGS_PATH,
  CONFIRM_PATH,
  DAYS_PATH,
  ORDERS_PATH,
  RECEPTION_PATH,
  WATCHES_PATH,
} from '../../src/booking/config'
import { addDays } from '../../src/catalogue/availability/local-time'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { JIH, saleFixtures } from '../products/sale-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger } from '../utils/ledger.utils'
import { bookingSpecApp, court, freeTheCourts, squashAt } from '../utils/my-bookings.utils'

/** Tuesday 10 November 2026, 10:00 at jih (CET). Squash's horizon is 14 days: the last date is 24 November. */
const NOW = '2026-11-10T09:00:00.000Z'
const TODAY = '2026-11-10'
const SQUASH = CATALOGUE_IDS.activities.squash
const LAST_DATE = addDays(TODAY, 14)
const BEYOND = addDays(TODAY, 20)
const UNAVAILABLE = (resource: string) => ({
  statusCode: 409,
  code: 'SLOT_UNAVAILABLE',
  message: 'This time cannot be booked online.',
  details: [resource],
})

/**
 * MEM-1, RES-4 (passes design §2.3, plan M2, Review Focus 16): only a customer's hold refuses. Beyond the activity's
 * horizon for everyone; a membership moves it to `min(today + H, endsOn)`; the desk stays free.
 */
describe('Booking horizon', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let f: ReturnType<typeof saleFixtures>

  const url = (path: string) => centreUrl('jih', path)
  const hold = (identity: TestUsername, date: string, resource = 1) =>
    request(app.getHttpServer())
      .post(url(`/${BOOKINGS_PATH}`))
      .set(getAuthHeader(identity))
      .send(squashAt(resource, date, '19:00'))
  const activityHorizon = async (identity: TestUsername | null): Promise<number> => {
    const req = request(app.getHttpServer()).get(url(`/${BOOKING_PATH}/${ACTIVITIES_PATH}`))
    const res = await (identity === null ? req : req.set(getAuthHeader(identity)))
    expect(res.status).toBe(200)
    return (res.body as { id: string; horizonDays: number }[]).find((a) => a.id === SQUASH)?.horizonDays ?? -1
  }
  const dayState = async (identity: TestUsername, date: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .get(url(`/${BOOKING_PATH}/${DAYS_PATH}`))
      .query({ activityId: SQUASH, from: date, to: date })
      .set(getAuthHeader(identity))
    expect(res.status).toBe(200)
    return (res.body as { days: { state: string }[] }).days[0]?.state ?? ''
  }

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    f = saleFixtures(app, db)
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await f.onJih(async (tx) => {
      await freeTheCourts(tx)
      await tx.customerGroupMembership.deleteMany({ where: { membershipId: { not: null } } })
      await tx.membership.deleteMany({})
    })
  })

  describe('effectiveLastDate', () => {
    it('is the activity horizon with no membership, and only ever widens', () => {
      expect(effectiveLastDate(TODAY, 14, [])).toBe(LAST_DATE)
      expect(effectiveLastDate(TODAY, 14, [{ horizonDays: 7, startsOn: TODAY, endsOn: addDays(TODAY, 300) }])).toBe(
        LAST_DATE,
      )
    })

    it('counts a membership only up to its own end, and takes the furthest', () => {
      const until = (days: number) => ({ horizonDays: 30, startsOn: TODAY, endsOn: addDays(TODAY, days) })
      expect(effectiveLastDate(TODAY, 14, [until(300)])).toBe(addDays(TODAY, 30))
      expect(effectiveLastDate(TODAY, 14, [until(20)])).toBe(addDays(TODAY, 20))
      expect(effectiveLastDate(TODAY, 14, [until(5)])).toBe(LAST_DATE)
      expect(
        effectiveLastDate(TODAY, 14, [
          { horizonDays: 21, startsOn: TODAY, endsOn: addDays(TODAY, 300) },
          { horizonDays: 30, startsOn: TODAY, endsOn: addDays(TODAY, 300) },
        ]),
      ).toBe(addDays(TODAY, 30))
    })

    it('adds nothing for a membership that starts past its own reach', () => {
      const late = { horizonDays: 30, startsOn: addDays(TODAY, 31), endsOn: addDays(TODAY, 300) }
      expect(effectiveLastDate(TODAY, 14, [late])).toBe(LAST_DATE)
    })
  })

  describe('withinHorizon, by the date of play', () => {
    const ahead = { horizonDays: 30, startsOn: addDays(TODAY, 20), endsOn: addDays(TODAY, 300) }
    const within = (days: number, memberships: Parameters<typeof withinHorizon>[3]) =>
      withinHorizon(addDays(TODAY, days), TODAY, 14, memberships)

    it("a later start leaves a gap: the activity's days, then the membership's from its start", () => {
      expect([14, 15, 19, 20, 30, 31].map((days) => within(days, [ahead]))).toEqual([
        true,
        false,
        false,
        true,
        true,
        false,
      ])
    })

    it('a period that follows a running one leaves none', () => {
      const running = { horizonDays: 30, startsOn: TODAY, endsOn: addDays(TODAY, 20) }
      const follows = { horizonDays: 30, startsOn: addDays(TODAY, 21), endsOn: addDays(TODAY, 300) }
      expect([20, 21, 30, 31].map((days) => within(days, [running, follows]))).toEqual([true, true, true, false])
    })
  })

  describe('a customer with no membership', () => {
    it('holds on the last date, and is refused the day after, on every court of an order', async () => {
      const onLastDate = await hold('test-customer', LAST_DATE)
      expect({ status: onLastDate.status, code: onLastDate.body.code }).toEqual({ status: 201, code: undefined })

      const after = await hold('test-customer', addDays(LAST_DATE, 1), 2)
      expect({ status: after.status, body: after.body }).toEqual({ status: 409, body: UNAVAILABLE(court(2)) })

      const twoCourts = await request(app.getHttpServer())
        .post(url(`/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-customer-trusted'))
        .send({ ...squashAt(3, BEYOND, '19:00'), resourceIds: [court(3), court(4)] })
      expect(twoCourts.status).toBe(409)
      expect(twoCourts.body.code).toBe('SLOT_UNAVAILABLE')
    })

    it('reads the activity horizon, as a guest does', async () => {
      expect(await activityHorizon(null)).toBe(14)
      expect(await activityHorizon('test-customer')).toBe(14)
      expect(await dayState('test-customer', BEYOND)).toBe('beyond_horizon')
    })
  })

  describe('a member', () => {
    /** A 12-month membership with a 30-day horizon, for test-customer. */
    const member = async (data = {}) => {
      await f.sell(await f.membership({ horizonDays: 30, ...data }), PEOPLE_IDS.jihCustomer, new Date(NOW))
      // The sale's charge with no money yet would be a debt, and a debt blocks online booking: the money has come here.
      await f.onJih((tx) => clearCentreLedger(tx, JIH))
    }

    it('holds and confirms beyond the activity horizon up to today + H, and no further', async () => {
      await member()
      const inside = await hold('test-customer', addDays(TODAY, 30))
      expect({ status: inside.status, code: inside.body.code }).toEqual({ status: 201, code: undefined })
      const confirmed = await request(app.getHttpServer())
        .post(url(`/${BOOKINGS_PATH}/${ORDERS_PATH}/${inside.body.orderId as string}/${CONFIRM_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({
          remainder: 'pay_later',
          addOns: [],
          expectedFingerprint: inside.body.price.fingerprint,
          acceptTermsVersion: null,
        })
      expect({ status: confirmed.status, code: confirmed.body.code }).toEqual({ status: 200, code: undefined })

      const outside = await hold('test-customer', addDays(TODAY, 31), 2)
      expect({ status: outside.status, body: outside.body }).toEqual({ status: 409, body: UNAVAILABLE(court(2)) })
    })

    it('bought ahead: reaches courts inside it before it starts, and none before its start', async () => {
      // Starts on day 20, reaches day 30; the activity's own horizon ends on day 14.
      const product = await f.membership({ horizonDays: 30, startChoice: true })
      const sales = app.get(ProductSalesService)
      await f.onJih(async (tx) => {
        const order = await sales.createOrder(tx, {
          profileId: PEOPLE_IDS.jihCustomer,
          product,
          staffId: null,
          updatedBy: null,
          now: new Date(NOW),
          validFrom: addDays(TODAY, 20),
        })
        await sales.fulfil(tx, {
          orderId: order.orderId,
          lineId: order.lineId,
          terms: order.terms,
          actor: { kind: 'system', staffId: null },
          now: new Date(NOW),
        })
        await clearCentreLedger(tx, JIH)
      })

      expect(await activityHorizon('test-customer')).toBe(30)
      expect(await dayState('test-customer', addDays(TODAY, 19))).toBe('beyond_horizon')
      expect(await dayState('test-customer', addDays(TODAY, 20))).toBe('free')
      const inGap = await hold('test-customer', addDays(TODAY, 19))
      expect({ status: inGap.status, body: inGap.body }).toEqual({ status: 409, body: UNAVAILABLE(court(1)) })
      const inside = await hold('test-customer', addDays(TODAY, 20))
      expect({ status: inside.status, code: inside.body.code }).toEqual({ status: 201, code: undefined })
      const past = await hold('test-customer', addDays(TODAY, 31), 2)
      expect({ status: past.status, body: past.body }).toEqual({ status: 409, body: UNAVAILABLE(court(2)) })
    })

    it('stops at the end of a membership that ends sooner', async () => {
      await member({ periodMonths: 1, horizonDays: 60 })
      // 10 November + 1 month − 1 day = 9 December, day 29.
      const onLastDay = await hold('test-customer', addDays(TODAY, 29))
      expect(onLastDay.status).toBe(201)
      const dayAfter = await hold('test-customer', addDays(TODAY, 30), 2)
      expect({ status: dayAfter.status, body: dayAfter.body }).toEqual({ status: 409, body: UNAVAILABLE(court(2)) })
    })

    it('widens the picker for the member only, on the activity, the days and the watch', async () => {
      await member()
      expect(await activityHorizon('test-customer')).toBe(30)
      expect(await activityHorizon(null)).toBe(14)
      expect(await activityHorizon('test-customer-trusted')).toBe(14)
      expect(await dayState('test-customer', BEYOND)).toBe('free')
      expect(await dayState('test-customer', addDays(TODAY, 31))).toBe('beyond_horizon')
      expect(await dayState('test-customer-trusted', BEYOND)).toBe('beyond_horizon')

      const watch = (identity: TestUsername) =>
        request(app.getHttpServer())
          .put(url(`/${BOOKING_PATH}/${WATCHES_PATH}`))
          .set(getAuthHeader(identity))
          .send({ activityId: SQUASH, date: BEYOND, part: 'all_day' })
      // The member's day is a bookable one with free times; for anyone else it can't be watched at all.
      expect((await watch('test-customer')).body.code).toBe('WATCH_NOT_NEEDED')
      expect((await watch('test-customer-trusted')).body.code).toBe('SLOT_UNAVAILABLE')
    })

    it('does not widen for another customer, or once voided', async () => {
      await member()
      const other = await hold('test-customer-trusted', BEYOND, 3)
      expect({ status: other.status, body: other.body }).toEqual({ status: 409, body: UNAVAILABLE(court(3)) })

      await f.onJih((tx) => tx.membership.updateMany({ data: { voidedAt: new Date(NOW) } }))
      const voided = await hold('test-customer', BEYOND, 4)
      expect({ status: voided.status, body: voided.body }).toEqual({ status: 409, body: UNAVAILABLE(court(4)) })
    })

    it('does not widen after the membership has ended', async () => {
      await member({ periodMonths: 1 })
      freezeDate('2026-12-10T09:00:00.000Z')
      const after = await hold('test-customer', '2026-12-30')
      expect({ status: after.status, body: after.body }).toEqual({ status: 409, body: UNAVAILABLE(court(1)) })
    })
  })

  describe('the desk', () => {
    it('stays free of any horizon', async () => {
      const slot = {
        activityId: SQUASH,
        resourceId: court(5),
        startsAt: squashAt(5, addDays(TODAY, 60), '19:00').startsAt,
        minutes: 60,
        addOns: [],
      }
      const quote = await request(app.getHttpServer())
        .post(url(`/${PRICING_PATH}/${DESK_QUOTES_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ ...slot, customerProfileId: null })
      expect(quote.status).toBe(200)
      const res = await request(app.getHttpServer())
        .post(url(`/${RECEPTION_PATH}/${BOOKINGS_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({
          ...slot,
          walkIn: { firstName: 'Martin', lastName: 'Šťastný', phone: '608 220 000' },
          payment: 'at_desk',
          expectedFingerprint: quote.body.fingerprint,
        })
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 201, code: undefined })
    })
  })
})
