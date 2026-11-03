import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { postSeededBenefitUse } from '../../prisma/seed/ledger.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { coverageCourtOf } from '../../src/booking/bookings/coverage-courts'
import {
  BOOKING_PATH,
  BOOKINGS_PATH,
  CANCEL_PATH,
  CONFIRM_PATH,
  HOLD_PATH,
  MY_BOOKINGS_PATH,
  MY_ORDERS_PATH,
  ORDERS_PATH,
  PRICE_PATH,
} from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, court, freeTheCourts, JIH, JIH_TIERS, setJihTiers } from '../utils/my-bookings.utils'
import { expectOptionalSignIn, expectSignedIn } from '../utils/security.utils'
import { membership } from './check-in-fixtures'

const ACT = CATALOGUE_IDS.activities
const PRICE = `/${BOOKING_PATH}/${PRICE_PATH}`
const BOOKINGS = `/${BOOKINGS_PATH}`
const orderOf = (orderId: string) => `${BOOKINGS}/${ORDERS_PATH}/${orderId}`
const confirmOf = (orderId: string) => `${orderOf(orderId)}/${CONFIRM_PATH}`
const holdOf = (orderId: string) => `${orderOf(orderId)}/${HOLD_PATH}`
const myOrderOf = (orderId: string) => `/${MY_ORDERS_PATH}/${orderId}`
const myBookingOf = (bookingId: string) => `/${MY_BOOKINGS_PATH}/${bookingId}`
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'
const TODAY = '2026-11-10'
/**
 * Thursday: Squash costs 300 an hour until 15:00, test-customer (Studenti and Členové) 220. test-customer-watch has
 * the default price and must prepay; test-customer may pay later through its group (`bookingSpecApp`).
 */
const D = '2026-11-12'
const AT_10 = jihAt(D, '10:00').toISOString()
const RAKETA = 'ca7a0000-0000-4000-8000-000000030001'
const HEX_64 = /^[0-9a-f]{64}$/

const squash = (resource: number, minutes = 60) => ({
  activityId: ACT.squash,
  resourceIds: [court(resource)],
  startsAt: AT_10,
  minutes,
})

describe('Benefit cards at checkout', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let multiSport: string
  let severMultiSport: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const url = (path: string) => centreUrl('jih', path)
  const server = () => app.getHttpServer()
  const as = (identity: TestUsername) => getAuthHeader(identity)

  /** The configuration T2's routes write, set as the owner. */
  const setProvider = (enabled: boolean) =>
    onJih((tx) => tx.benefitProvider.update({ where: { id: multiSport }, data: { enabled } }))
  const setCoverage = (minutesPerCard: number | null, activityId: string = ACT.squash) =>
    onJih(async (tx) => {
      await tx.benefitCoverage.deleteMany({ where: { providerId: multiSport, activityId } })
      if (minutesPerCard !== null)
        await tx.benefitCoverage.create({ data: { centreId: JIH, providerId: multiSport, activityId, minutesPerCard } })
    })

  const priceBody = (resource: number, minutes: number, cards?: number) => ({
    activityId: ACT.squash,
    resourceId: court(resource),
    startsAt: AT_10,
    minutes,
    addOns: [],
    ...(cards === undefined ? {} : { benefitCards: { providerId: multiSport, cards } }),
  })
  const price = (identity: TestUsername, body: object) =>
    request(server()).post(url(PRICE)).set(as(identity)).send(body)
  const hold = (identity: TestUsername, body: object) =>
    request(server()).post(url(BOOKINGS)).set(as(identity)).send(body)
  const confirm = (identity: TestUsername, orderId: string, body: object) =>
    request(server())
      .post(url(confirmOf(orderId)))
      .set(as(identity))
      .send(body)

  interface HeldOrder {
    orderId: string
    bookings: { id: string; resource: { id: string } }[]
    price: { fingerprint: string; totalMinor: number; checkout: unknown; benefit: unknown }
  }
  const held = async (identity: TestUsername, body: object): Promise<HeldOrder> => {
    const res = await hold(identity, body)
    expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
    return res.body as HeldOrder
  }
  const confirmBody = (fingerprint: string, benefitCards?: object, overrides: object = {}) => ({
    remainder: 'pay_later',
    addOns: [],
    expectedFingerprint: fingerprint,
    acceptTermsVersion: null,
    ...(benefitCards === undefined ? {} : { benefitCards }),
    ...overrides,
  })
  const cardsOf = (cards: number, expectedRemainderMinor: number) => ({
    providerId: multiSport,
    cards,
    expectedRemainderMinor,
  })
  const usesOfOrder = (orderId: string) =>
    onJih((tx) =>
      tx.benefitCardUse.findMany({
        where: { booking: { orderId } },
        select: {
          bookingId: true,
          providerId: true,
          cardsDeclared: true,
          minutesPerCard: true,
          cardsUsed: true,
          coveredMinutes: true,
          coveredMinor: true,
          confirmedAt: true,
          confirmedByStaffId: true,
        },
        orderBy: { id: 'asc' },
      }),
    )
  const pending = (bookingId: string, cardsDeclared: number, minutesPerCard = 30) => ({
    bookingId,
    providerId: multiSport,
    cardsDeclared,
    minutesPerCard,
    cardsUsed: null,
    coveredMinutes: null,
    coveredMinor: null,
    confirmedAt: null,
    confirmedByStaffId: null,
  })
  const conflict = (code: string, message: string, details?: string[]) => ({
    statusCode: 409,
    code,
    message,
    ...(details ? { details } : {}),
  })
  const NOT_COVERED = conflict('BENEFIT_NOT_COVERED', 'This benefit card does not cover this activity.')
  const METHOD_UNAVAILABLE = conflict(
    'PAYMENT_METHOD_UNAVAILABLE',
    'This payment method is not available for this booking.',
  )
  const OFFER = (maxCards: number, minutesPerCard = 30) => ({
    providerId: multiSport,
    providerName: 'MultiSport',
    minutesPerCard,
    maxCards,
  })

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    multiSport = (
      await onJih((tx) =>
        tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' }, select: { id: true } }),
      )
    ).id
    severMultiSport = (
      await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.benefitProvider.findFirstOrThrow({
          where: { centreId: CENTRE_IDS.sever, name: 'MultiSport' },
          select: { id: true },
        }),
      )
    ).id
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await onJih(freeTheCourts)
    await setProvider(true)
    await setCoverage(30)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${PRICE}`, () => {
    it('keeps the optional sign-in floor', async () => {
      await expectOptionalSignIn(app, 'post', url(PRICE))
    })

    it('offers the scheme without cards: benefit null, the customer’s own methods, maxCards for the courts', async () => {
      const res = await price('test-customer', priceBody(1, 90)).expect(200)
      expect(res.body.benefit).toBeNull()
      expect(res.body.checkout).toEqual({
        remainderMethods: ['pay_later'],
        payLaterReason: 'group',
        benefitOffers: [OFFER(3)],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
    })

    it('offers nothing for a provider that is off or an activity it does not cover', async () => {
      await setProvider(false)
      const off = await price('test-customer', priceBody(1, 60)).expect(200)
      expect(off.body.checkout.benefitOffers).toEqual([])
      await setProvider(true)
      await setCoverage(null)
      const uncovered = await price('test-customer', priceBody(1, 60)).expect(200)
      expect(uncovered.body.checkout.benefitOffers).toEqual([])
    })

    it('answers what one card covers and what is left (§2.3), the methods answering for that remainder', async () => {
      const res = await price('test-customer-watch', priceBody(1, 60, 1)).expect(200)
      expect(res.body.benefit).toEqual({
        providerId: multiSport,
        providerName: 'MultiSport',
        minutesPerCard: 30,
        maxCards: 2,
        cards: 1,
        coveredMinor: 15000,
        remainderMinor: 15000,
        courts: [{ resourceId: court(1), cards: 1, coveredMinutes: 30, coveredMinor: 15000, remainderMinor: 15000 }],
      })
      expect(res.body.checkout).toEqual({
        remainderMethods: [],
        payLaterReason: null,
        benefitOffers: [OFFER(2)],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
    })

    it('makes a fully covered booking pay later by nature (benefit_card), for a customer who must prepay', async () => {
      const res = await price('test-customer-watch', priceBody(1, 60, 2)).expect(200)
      expect(res.body.benefit.remainderMinor).toBe(0)
      expect(res.body.benefit.coveredMinor).toBe(30000)
      expect(res.body.checkout).toEqual({
        remainderMethods: ['pay_later'],
        payLaterReason: 'benefit_card',
        benefitOffers: [OFFER(2)],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
    })

    it('leaves a pay-later customer’s own reason while a remainder is left', async () => {
      const res = await price('test-customer', priceBody(1, 60, 1)).expect(200)
      expect(res.body.benefit.remainderMinor).toBe(11000)
      expect(res.body.checkout.remainderMethods).toEqual(['pay_later'])
      expect(res.body.checkout.payLaterReason).toBe('group')
    })

    it('leaves add-ons to pay: cards cover the play only', async () => {
      const res = await price('test-customer', {
        ...priceBody(1, 60, 2),
        addOns: [{ addOnId: RAKETA, quantity: 1 }],
      }).expect(200)
      expect(res.body.totalMinor).toBe(27000)
      expect(res.body.benefit.coveredMinor).toBe(22000)
      expect(res.body.benefit.remainderMinor).toBe(5000)
      expect(res.body.checkout.payLaterReason).toBe('group')
    })

    it('never changes the lines, the total or the fingerprint (PRC-7)', async () => {
      const without = await price('test-customer', priceBody(1, 60)).expect(200)
      const withCards = await price('test-customer', priceBody(1, 60, 2)).expect(200)
      expect(without.body.fingerprint).toMatch(HEX_64)
      expect(withCards.body.fingerprint).toBe(without.body.fingerprint)
      expect(withCards.body.totalMinor).toBe(without.body.totalMinor)
      expect(withCards.body.lines).toEqual(without.body.lines)
    })

    it('allocates one number over two courts of different lengths in court display order', async () => {
      const res = await price('test-customer', {
        activityId: ACT.squash,
        startsAt: AT_10,
        minutes: 60,
        courts: [
          { resourceId: court(2), addOns: [], minutes: 90 },
          { resourceId: court(1), addOns: [] },
        ],
        benefitCards: { providerId: multiSport, cards: 3 },
      }).expect(200)
      expect(res.body.benefit).toEqual(
        expect.objectContaining({
          maxCards: 5,
          cards: 3,
          coveredMinor: 33000,
          remainderMinor: 22000,
          courts: [
            { resourceId: court(1), cards: 2, coveredMinutes: 60, coveredMinor: 22000, remainderMinor: 0 },
            { resourceId: court(2), cards: 1, coveredMinutes: 30, coveredMinor: 11000, remainderMinor: 22000 },
          ],
        }),
      )
    })

    it('gives a guest no coverage and no error, whatever the provider', async () => {
      for (const providerId of [multiSport, severMultiSport]) {
        const res = await request(server())
          .post(url(PRICE))
          .send({ ...priceBody(1, 60), benefitCards: { providerId, cards: 1 } })
          .expect(200)
        expect(res.body.checkout).toBeNull()
        expect(res.body.benefit).toBeNull()
      }
    })

    it('answers 409 BENEFIT_NOT_COVERED for a provider that is off or does not cover the activity', async () => {
      await setProvider(false)
      const off = await price('test-customer', priceBody(1, 60, 1)).expect(409)
      expect(off.body).toEqual(NOT_COVERED)
      await setProvider(true)
      await setCoverage(null)
      const uncovered = await price('test-customer', priceBody(1, 60, 1)).expect(409)
      expect(uncovered.body).toEqual(NOT_COVERED)
    })

    it('answers 409 BENEFIT_CARDS_TOO_MANY [maxCards] above what the courts need', async () => {
      const res = await price('test-customer', priceBody(1, 60, 3)).expect(409)
      expect(res.body).toEqual(conflict('BENEFIT_CARDS_TOO_MANY', 'This booking needs fewer benefit cards.', ['2']))
    })

    it('answers 404 for another centre’s provider and an unknown one (XC-3)', async () => {
      for (const providerId of [severMultiSport, '00000000-0000-4000-8000-00000000dead']) {
        const res = await price('test-customer', {
          ...priceBody(1, 60),
          benefitCards: { providerId, cards: 1 },
        }).expect(404)
        expect(res.body).toEqual(RECORD_NOT_FOUND)
      }
    })

    it('rejects undeclared fields and an out-of-range or fractional count (400)', async () => {
      const cases: [object, string[]][] = [
        [{ cards: 1, coveredMinor: 1 }, ['benefitCards.property coveredMinor should not exist']],
        [{ cards: 1, minutesPerCard: 60 }, ['benefitCards.property minutesPerCard should not exist']],
        [{ cards: 1, remainderMinor: 0 }, ['benefitCards.property remainderMinor should not exist']],
        [{ cards: 0 }, ['benefitCards.cards must not be less than 1']],
        [{ cards: -1 }, ['benefitCards.cards must not be less than 1']],
        [{ cards: 481 }, ['benefitCards.cards must not be greater than 480']],
        [{ cards: 1.5 }, ['benefitCards.cards must be an integer number']],
      ]
      for (const [benefitCards, messages] of cases) {
        const res = await price('test-customer', {
          ...priceBody(1, 60),
          benefitCards: { providerId: multiSport, ...benefitCards },
        }).expect(400)
        expect(res.body).toEqual(invalid(messages))
      }
    })
  })

  describe(`[POST] ${BOOKINGS}`, () => {
    it('lets a customer who must prepay hold when a scheme is on offer', async () => {
      const order = await held('test-customer-watch', squash(1))
      expect(order.price.checkout).toEqual({
        remainderMethods: [],
        payLaterReason: null,
        benefitOffers: [OFFER(2)],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
      expect(order.price.benefit).toBeNull()
      expect(await usesOfOrder(order.orderId)).toEqual([])
    })

    it('still refuses a customer who must prepay when nothing is on offer (409 ONLINE_PAYMENT_UNAVAILABLE)', async () => {
      await setCoverage(null)
      const res = await hold('test-customer-watch', squash(1)).expect(409)
      expect(res.body.code).toBe('ONLINE_PAYMENT_UNAVAILABLE')
    })

    it('answers the same offers when the checkout reloads the order, for every court', async () => {
      const order = await held('test-customer', {
        activityId: ACT.squash,
        items: [
          { resourceId: court(2), startsAt: AT_10, minutes: 90 },
          { resourceId: court(1), startsAt: AT_10, minutes: 60 },
        ],
      })
      const res = await request(server())
        .get(url(orderOf(order.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect(res.body.price.checkout.benefitOffers).toEqual([OFFER(5)])
    })
  })

  describe(`[POST] ${confirmOf(':orderId')}`, () => {
    it('401 without a token and with a garbage token', async () => {
      await expectSignedIn(app, 'post', url(confirmOf('00000000-0000-4000-8000-00000000dead')))
    })

    it('confirms a fully covered booking of a customer who must prepay: one pending use, full lines, the shared lock', async () => {
      const lock = jest.spyOn(ConfigScope.prototype, 'lockShared')
      const order = await held('test-customer-watch', squash(1))
      const [booking] = order.bookings
      const res = await confirm(
        'test-customer-watch',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(2, 0)),
      ).expect(200)
      expect(lock).toHaveBeenCalledTimes(1)
      expect(res.body.benefit).toEqual({
        providerName: 'MultiSport',
        cardsDeclared: 2,
        cardsUsed: null,
        coveredMinor: 30000,
        remainderMinor: 0,
      })
      expect(res.body.bookings[0].benefit).toEqual(res.body.benefit)
      // Nothing is settled before check-in, and the lines stay at the full price (design §2.2).
      expect(res.body.totalMinor).toBe(30000)
      expect(res.body.payment).toEqual({ state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 30000 })
      expect(res.body.bookings[0].lines).toEqual([expect.objectContaining({ kind: 'court_time', amountMinor: 30000 })])
      expect(await usesOfOrder(order.orderId)).toEqual([pending(booking?.id ?? '', 2)])
      const stored = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({
          where: { id: booking?.id ?? '' },
          select: {
            status: true,
            payLater: true,
            events: { where: { toStatus: 'confirmed_unpaid' }, select: { details: true } },
          },
        }),
      )
      expect(stored).toEqual({
        status: 'confirmed_unpaid',
        payLater: true,
        events: [{ details: { benefit: { providerId: multiSport, cards: 2 } } }],
      })
    })

    it('refuses a customer who must prepay with a remainder left (409 PAYMENT_METHOD_UNAVAILABLE), writing nothing', async () => {
      const order = await held('test-customer-watch', squash(1))
      const res = await confirm(
        'test-customer-watch',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(1, 15000)),
      ).expect(409)
      expect(res.body).toEqual(METHOD_UNAVAILABLE)
      expect(await usesOfOrder(order.orderId)).toEqual([])
    })

    it('refuses a customer who must prepay without cards, even with a scheme on offer', async () => {
      const order = await held('test-customer-watch', squash(1))
      const res = await confirm('test-customer-watch', order.orderId, confirmBody(order.price.fingerprint)).expect(409)
      expect(res.body).toEqual(METHOD_UNAVAILABLE)
    })

    it('confirms a remainder for a customer who may pay later', async () => {
      const order = await held('test-customer', squash(1))
      const res = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(1, 11000)),
      ).expect(200)
      expect(res.body.benefit).toEqual({
        providerName: 'MultiSport',
        cardsDeclared: 1,
        cardsUsed: null,
        coveredMinor: 11000,
        remainderMinor: 11000,
      })
    })

    it('leaves a confirmation without cards as it was: no use, benefit null', async () => {
      const order = await held('test-customer', squash(1))
      const res = await confirm('test-customer', order.orderId, confirmBody(order.price.fingerprint)).expect(200)
      expect(res.body.benefit).toBeNull()
      expect(res.body.bookings[0].benefit).toBeNull()
      expect(await usesOfOrder(order.orderId)).toEqual([])
      const event = await onJih((tx) =>
        tx.bookingEvent.findFirstOrThrow({
          where: { bookingId: order.bookings[0]?.id ?? '', toStatus: 'confirmed_unpaid' },
          select: { details: true },
        }),
      )
      expect(event.details).toBeNull()
    })

    it('answers 409 BENEFIT_COVERAGE_CHANGED [remainderMinor] after a coverage change during the hold', async () => {
      const order = await held('test-customer', squash(1))
      await setCoverage(60)
      const res = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(1, 11000)),
      ).expect(409)
      expect(res.body).toEqual(
        conflict('BENEFIT_COVERAGE_CHANGED', 'What the cards cover has changed since it was shown.', ['0']),
      )
      expect(await usesOfOrder(order.orderId)).toEqual([])
    })

    it('answers 409 BENEFIT_NOT_COVERED when the provider is turned off or its coverage cleared during the hold', async () => {
      const order = await held('test-customer', squash(1))
      await setProvider(false)
      const off = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(2, 0)),
      ).expect(409)
      expect(off.body).toEqual(NOT_COVERED)
      await setProvider(true)
      await setCoverage(null)
      const cleared = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(2, 0)),
      ).expect(409)
      expect(cleared.body).toEqual(NOT_COVERED)
    })

    it('answers 409 BENEFIT_CARDS_TOO_MANY and 404 for another centre’s provider (XC-3), writing nothing', async () => {
      const order = await held('test-customer', squash(1))
      const many = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(3, 0)),
      ).expect(409)
      expect(many.body.details).toEqual(['2'])
      const foreign = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, { ...cardsOf(1, 11000), providerId: severMultiSport }),
      ).expect(404)
      expect(foreign.body).toEqual(RECORD_NOT_FOUND)
      expect(await usesOfOrder(order.orderId)).toEqual([])
    })

    it('answers PRICE_CHANGED before it looks at the cards; another customer’s order is 404', async () => {
      const order = await held('test-customer', squash(1))
      const stale = await confirm('test-customer', order.orderId, confirmBody('0'.repeat(64), cardsOf(2, 0))).expect(
        409,
      )
      expect(stale.body.code).toBe('PRICE_CHANGED')
      const theirs = await confirm(
        'test-customer-watch',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(2, 0)),
      ).expect(404)
      expect(theirs.body.code).toBe('NOT_FOUND')
    })

    it('rejects figures the server computes and an out-of-range count (400, XC-8)', async () => {
      const order = await held('test-customer', squash(1))
      const cases: [object, string][] = [
        [{ coveredMinor: 1 }, 'benefitCards.property coveredMinor should not exist'],
        [{ minutesPerCard: 60 }, 'benefitCards.property minutesPerCard should not exist'],
        [{ remainderMinor: 0 }, 'benefitCards.property remainderMinor should not exist'],
        [{ status: 'confirmed_paid' }, 'benefitCards.property status should not exist'],
        [{ cards: 0 }, 'benefitCards.cards must not be less than 1'],
        [{ cards: -1 }, 'benefitCards.cards must not be less than 1'],
        [{ cards: 481 }, 'benefitCards.cards must not be greater than 480'],
        [{ cards: 1.5 }, 'benefitCards.cards must be an integer number'],
        [{ expectedRemainderMinor: -1 }, 'benefitCards.expectedRemainderMinor must not be less than 0'],
      ]
      for (const [fields, message] of cases) {
        const res = await confirm(
          'test-customer',
          order.orderId,
          confirmBody(order.price.fingerprint, { ...cardsOf(2, 0), ...fields }),
        ).expect(400)
        expect(res.body).toEqual(invalid([message]))
      }
      expect(await usesOfOrder(order.orderId)).toEqual([])
    })

    it('allocates over two courts of different lengths in display order, each owning its share', async () => {
      const order = await held('test-customer', {
        activityId: ACT.squash,
        items: [
          { resourceId: court(2), startsAt: AT_10, minutes: 90 },
          { resourceId: court(1), startsAt: AT_10, minutes: 60 },
        ],
      })
      const [first, second] = order.bookings
      expect(first?.resource.id).toBe(court(1))
      const res = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(3, 22000)),
      ).expect(200)
      expect(await usesOfOrder(order.orderId)).toEqual([pending(first?.id ?? '', 2), pending(second?.id ?? '', 1)])
      expect(res.body.benefit).toEqual({
        providerName: 'MultiSport',
        cardsDeclared: 3,
        cardsUsed: null,
        coveredMinor: 33000,
        remainderMinor: 22000,
      })
      expect(res.body.bookings.map((booking: { benefit: unknown }) => booking.benefit)).toEqual([
        { providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: null, coveredMinor: 22000, remainderMinor: 0 },
        { providerName: 'MultiSport', cardsDeclared: 1, cardsUsed: null, coveredMinor: 11000, remainderMinor: 22000 },
      ])
    })

    it('writes no use for a court the cards do not reach: the order’s remainder still counts its whole price', async () => {
      const order = await held('test-customer', {
        activityId: ACT.squash,
        resourceIds: [court(1), court(2)],
        startsAt: AT_10,
        minutes: 60,
      })
      const [first, second] = order.bookings
      const res = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(order.price.fingerprint, cardsOf(2, 22000)),
      ).expect(200)
      expect(await usesOfOrder(order.orderId)).toEqual([pending(first?.id ?? '', 2)])
      expect(res.body.bookings[1].benefit).toBeNull()
      expect(res.body.benefit.remainderMinor).toBe(22000)
      const event = await onJih((tx) =>
        tx.bookingEvent.findFirstOrThrow({
          where: { bookingId: second?.id ?? '', toStatus: 'confirmed_unpaid' },
          select: { details: true },
        }),
      )
      expect(event.details).toBeNull()
    })

    it('leaves add-ons to pay, on the booking and the order', async () => {
      const order = await held('test-customer', squash(1))
      const [booking] = order.bookings
      const priced = await price('test-customer', {
        ...priceBody(1, 60, 2),
        addOns: [{ addOnId: RAKETA, quantity: 1 }],
      }).expect(200)
      const res = await confirm(
        'test-customer',
        order.orderId,
        confirmBody(priced.body.fingerprint as string, cardsOf(2, 5000), {
          addOns: [{ bookingId: booking?.id, addOnId: RAKETA, quantity: 1 }],
        }),
      ).expect(200)
      expect(res.body.totalMinor).toBe(27000)
      expect(res.body.benefit.coveredMinor).toBe(22000)
      expect(res.body.benefit.remainderMinor).toBe(5000)
    })

    it('keeps the snapshot after a coverage change: the booking’s figures and my bookings do not move (XC-26)', async () => {
      const order = await held('test-customer', squash(1))
      const [booking] = order.bookings
      await confirm('test-customer', order.orderId, confirmBody(order.price.fingerprint, cardsOf(1, 11000))).expect(200)
      await setCoverage(60)
      expect(await usesOfOrder(order.orderId)).toEqual([pending(booking?.id ?? '', 1, 30)])
      const summary = {
        providerName: 'MultiSport',
        cardsDeclared: 1,
        cardsUsed: null,
        coveredMinor: 11000,
        remainderMinor: 11000,
      }
      const myOrder = await request(server())
        .get(url(myOrderOf(order.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect(myOrder.body.benefit).toEqual(summary)
      const detail = await request(server())
        .get(url(myBookingOf(booking?.id ?? '')))
        .set(as('test-customer'))
        .expect(200)
      expect(detail.body.benefit).toEqual(summary)
      const page = await request(server())
        .get(url(`/${MY_BOOKINGS_PATH}`))
        .query({ scope: 'upcoming', pageSize: 10, pageNumber: 0 })
        .set(as('test-customer'))
        .expect(200)
      const row = page.body.data.find((item: { id: string }) => item.id === booking?.id)
      expect(row.benefit).toEqual(summary)
      // The cards wait for the desk: the booking's own outstanding stands, and nothing can be charged online.
      expect(row.orderPayableMinor).toBe(detail.body.orderPayableMinor)
      expect({ outstanding: row.payment.outstandingMinor > 0, payable: row.orderPayableMinor }).toEqual({
        outstanding: true,
        payable: 0,
      })
    })

    it('shows a confirmed use’s own amount, not the declared cards', async () => {
      const order = await held('test-customer', squash(1))
      const [booking] = order.bookings
      await confirm('test-customer', order.orderId, confirmBody(order.price.fingerprint, cardsOf(2, 0))).expect(200)
      await onJih(async (tx) => {
        const use = await tx.benefitCardUse.update({
          where: { centreId_bookingId: { centreId: JIH, bookingId: booking?.id ?? '' } },
          data: { cardsUsed: 1, coveredMinutes: 30, coveredMinor: 11000, confirmedAt: new Date(NOW) },
        })
        await postSeededBenefitUse(tx, {
          bookingId: use.bookingId,
          providerId: use.providerId,
          coveredMinor: 11000,
          at: new Date(NOW),
          staffId: null,
        })
      })
      const detail = await request(server())
        .get(url(myBookingOf(booking?.id ?? '')))
        .set(as('test-customer'))
        .expect(200)
      expect(detail.body.benefit).toEqual({
        providerName: 'MultiSport',
        cardsDeclared: 2,
        cardsUsed: 1,
        coveredMinor: 11000,
        remainderMinor: 11000,
      })
      expect(detail.body.payment).toEqual({
        state: 'partly_paid',
        payLater: true,
        settledMinor: 11000,
        outstandingMinor: 11000,
      })
    })

    it('leaves no use after a released or an expired hold', async () => {
      const released = await held('test-customer', squash(1))
      await request(server())
        .delete(url(holdOf(released.orderId)))
        .set(as('test-customer'))
        .expect(204)
      expect(await usesOfOrder(released.orderId)).toEqual([])
      const expired = await held('test-customer', squash(2))
      freezeDate('2026-11-10T12:00:00.000Z')
      const late = await confirm(
        'test-customer',
        expired.orderId,
        confirmBody(expired.price.fingerprint, cardsOf(2, 0)),
      ).expect(409)
      expect(late.body.code).toBe('HOLD_EXPIRED')
      expect(await usesOfOrder(expired.orderId)).toEqual([])
    })

    it('cancelling one court leaves the other its share and remainder; the order counts only what takes place', async () => {
      const order = await held('test-customer', {
        activityId: ACT.squash,
        resourceIds: [court(1), court(2)],
        startsAt: AT_10,
        minutes: 60,
      })
      const [first, second] = order.bookings
      await confirm('test-customer', order.orderId, confirmBody(order.price.fingerprint, cardsOf(3, 11000))).expect(200)
      await request(server())
        .post(url(`/${MY_BOOKINGS_PATH}/${first?.id ?? ''}/${CANCEL_PATH}`))
        .set(as('test-customer'))
        .send({ expectedFeeMinor: 0 })
        .expect(200)
      expect(await usesOfOrder(order.orderId)).toEqual([pending(first?.id ?? '', 2), pending(second?.id ?? '', 1)])
      const res = await request(server())
        .get(url(myOrderOf(order.orderId)))
        .set(as('test-customer'))
        .expect(200)
      const share = {
        providerName: 'MultiSport',
        cardsDeclared: 1,
        cardsUsed: null,
        coveredMinor: 11000,
        remainderMinor: 11000,
      }
      expect(res.body.bookings[1].benefit).toEqual(share)
      expect(res.body.benefit).toEqual(share)
      expect(res.body.totalMinor).toBe(22000)
    })

    it('BKG-13: a late cancellation of a pending benefit booking takes its fee on the full lines at the group rate, as debt', async () => {
      await onJih(async (tx) => {
        await membership(tx, {
          profileId: PEOPLE_IDS.jihTrusted,
          groupId: PRICING_IDS.groups.studenti,
          source: 'manual',
          validFrom: TODAY,
          validUntil: null,
        })
        await setJihTiers(tx, JIH_TIERS)
      })
      const order = await held('test-customer-trusted', squash(1))
      const [booking] = order.bookings
      expect(order.price.totalMinor).toBe(22000)
      await confirm('test-customer-trusted', order.orderId, confirmBody(order.price.fingerprint, cardsOf(2, 0))).expect(
        200,
      )
      // 10 h before the start: the 50 % tier, of Studenti's 220 Kč and not of nothing or of the regular 300 Kč.
      freezeDate(new Date(new Date(AT_10).getTime() - 10 * 3_600_000).toISOString())
      const res = await request(server())
        .post(url(`/${MY_BOOKINGS_PATH}/${booking?.id ?? ''}/${CANCEL_PATH}`))
        .set(as('test-customer-trusted'))
        .send({ expectedFeeMinor: 11000 })
        .expect(200)
      expect(res.body.fee).toEqual({ amountMinor: 11000, outstandingMinor: 11000, waivedMinor: 0 })
      expect(res.body.lines).toEqual([
        expect.objectContaining({ kind: 'court_time', amountMinor: 22000 }),
        expect.objectContaining({ kind: 'cancellation_fee', amountMinor: 11000 }),
      ])
      expect(await usesOfOrder(order.orderId)).toEqual([pending(booking?.id ?? '', 2)])
      const next = await hold('test-customer-trusted', squash(2)).expect(409)
      expect(next.body).toEqual({
        statusCode: 409,
        code: 'BOOKING_BLOCKED_DEBT',
        message: expect.any(String),
        details: ['11000'],
      })
    })
  })

  describe('coverageCourtOf', () => {
    it('reads a moved booking’s current revision: play without add-ons, a surcharge counted, the total net of reversals', () => {
      expect(
        coverageCourtOf(
          {
            id: 'booking',
            startsAt: new Date('2026-11-12T09:00:00.000Z'),
            endsAt: new Date('2026-11-12T10:30:00.000Z'),
            resource: { id: 'court' },
            orderLines: [
              { kind: 'court_time', revision: 0, amountMinor: 30000 },
              { kind: 'reversal', revision: 1, amountMinor: -30000 },
              { kind: 'court_time', revision: 1, amountMinor: 45000 },
              { kind: 'surcharge', revision: 1, amountMinor: 2000 },
              { kind: 'add_on', revision: 1, amountMinor: 5000 },
              { kind: 'cancellation_fee', revision: 1, amountMinor: 1000 },
            ],
          },
          700,
        ),
      ).toEqual({
        bookingId: 'booking',
        resourceId: 'court',
        minutes: 90,
        playMinor: 47000,
        totalMinor: 52000,
        settledByOthersMinor: 700,
      })
    })
  })
})
