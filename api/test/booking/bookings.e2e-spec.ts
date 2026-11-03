import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { rethrowBookingOverlap } from '../../src/booking/bookings/booking-overlap'
import { HoldExpiryService } from '../../src/booking/bookings/hold-expiry.service'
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
import { addDays } from '../../src/catalogue/availability/local-time'
import { PRICE_LISTS_PATH, PRICING_PATH, PUBLISH_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { OrdersService } from '../../src/sales/orders/orders.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { clearCentreLedger, postFixtureDebt } from '../utils/ledger.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const PRICE = `/${BOOKING_PATH}/${PRICE_PATH}`
const BOOKINGS = `/${BOOKINGS_PATH}`
const orderOf = (orderId: string) => `${BOOKINGS}/${ORDERS_PATH}/${orderId}`
const confirmOf = (orderId: string) => `${orderOf(orderId)}/${CONFIRM_PATH}`
const holdOf = (orderId: string) => `${orderOf(orderId)}/${HOLD_PATH}`
const myOrderOf = (orderId: string) => `/${MY_ORDERS_PATH}/${orderId}`
/** The seeded test centre's default court limit (the column default; the dev seed sets jih to 2). */
const COURT_LIMIT = 4
const ACT = CATALOGUE_IDS.activities
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const BADMINTON_KURT_1 = court(7)
const RAKETA = 'ca7a0000-0000-4000-8000-000000030001'
const MICE = 'ca7a0000-0000-4000-8000-000000030002'
const SEVER_COURT = court(101)
const SEVER_ADD_ON = 'ca7a0000-0000-4000-8000-000000039201'
const HEX_64 = /^[0-9a-f]{64}$/
/** Tuesday 10 November 2026, 10:00 at jih (CET): the clock of every test unless it moves it. */
const NOW = '2026-11-10T09:00:00.000Z'
const TODAY = '2026-11-10'
/** Thursday: Squash costs 400 an hour from 15:00, Členové 320 (prisma/seed/pricing.seed.ts). */
const D = '2026-11-12'
const MINUTE = 60_000
const HOLD_EXPIRED = {
  statusCode: 409,
  code: 'HOLD_EXPIRED',
  message: 'The time held for this booking ran out; choose the time again.',
}
const ORDER_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The order was not found.' }
const NOT_HELD = {
  statusCode: 409,
  code: 'BOOKING_NOT_HELD',
  message: 'The booking is no longer held: it was confirmed or released.',
}
/** Where `squash(1, '19:00')` lies, as every booking answer shows it. */
const KURT_1_AT_19 = {
  activity: { id: ACT.squash, name: 'Squash' },
  resource: { id: court(1), name: 'Kurt 1', surface: 'wood', surfaceName: null, indoor: true },
  date: D,
  startMinute: 1140,
  endMinute: 1200,
  startsAt: '2026-11-12T18:00:00.000Z',
  endsAt: '2026-11-12T19:00:00.000Z',
  minutes: 60,
}
/** A price line of one hour of court time at 19:00 on the court. */
const courtLine = (resourceId: string, amountMinor: number, time = '19:00') => ({
  kind: 'court_time',
  label: null,
  addOnId: null,
  resourceId,
  quantity: 60,
  unitPriceMinor: amountMinor,
  amountMinor,
  vatRateBp: 2100,
  startsAt: jihAt(D, time).toISOString(),
  endsAt: new Date(jihAt(D, time).getTime() + 60 * 60_000).toISOString(),
})

interface HoldBody {
  activityId: string
  resourceIds: string[]
  startsAt: string
  minutes: number
}

const squashOn = (resources: number[], time: string, minutes = 60, date = D): HoldBody => ({
  activityId: ACT.squash,
  resourceIds: resources.map(court),
  startsAt: jihAt(date, time).toISOString(),
  minutes,
})
const squash = (resource: number, time: string, minutes = 60, date = D): HoldBody =>
  squashOn([resource], time, minutes, date)
/** A one-court hold body as the single-court price check takes it. */
const single = ({ resourceIds, ...body }: HoldBody): object => ({ ...body, resourceId: resourceIds[0] })

describe('BookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let defaultGroupId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const url = (path: string) => centreUrl('jih', path)
  const as = (identity: TestUsername | null) => (identity === null ? {} : getAuthHeader(identity))

  const price = (identity: TestUsername | null, body: HoldBody, extra: object = {}) =>
    request(server())
      .post(url(PRICE))
      .set(as(identity))
      .send({ addOns: [], ...single(body), ...extra })
  const hold = (identity: TestUsername, body: object) =>
    request(server()).post(url(BOOKINGS)).set(as(identity)).send(body)
  const confirm = (identity: TestUsername, id: string, body: object) =>
    request(server())
      .post(url(confirmOf(id)))
      .set(as(identity))
      .send(body)
  const release = (identity: TestUsername, id: string) =>
    request(server())
      .delete(url(holdOf(id)))
      .set(as(identity))

  /** A 201 hold: its order, its bookings (display order), the first booking's id and the order price. */
  const held = async (identity: TestUsername, body: HoldBody) => {
    const res = await hold(identity, body)
    expect({ status: res.status, body: res.status === 201 ? undefined : res.body }).toEqual({
      status: 201,
      body: undefined,
    })
    const order = res.body as {
      orderId: string
      bookings: { id: string; resource: { id: string } }[]
      price: { fingerprint: string; totalMinor: number }
    }
    return { ...order, id: order.bookings[0]?.id ?? '' }
  }
  const confirmBody = (fingerprint: string, overrides: object = {}) => ({
    remainder: 'pay_later',
    addOns: [],
    expectedFingerprint: fingerprint,
    acceptTermsVersion: null,
    ...overrides,
  })
  const error = (statusCode: number, code: string, message: string, details?: string[]) => ({
    statusCode,
    code,
    message,
    ...(details ? { details } : {}),
  })
  const booking = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          status: true,
          holdExpiresAt: true,
          payLater: true,
          version: true,
          updatedBy: true,
          pricingTrace: true,
          order: { select: { status: true } },
          orderLines: {
            select: { kind: true, label: true, addOnId: true, quantity: true, amountMinor: true },
            orderBy: { id: 'asc' },
          },
          events: {
            select: { kind: true, fromStatus: true, toStatus: true, actorKind: true, actorAccountId: true },
            orderBy: { id: 'asc' },
          },
          participants: { select: { personId: true } },
        },
      }),
    )
  const outbox = () =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        select: { kind: true, dedupeKey: true, recipientProfileId: true, payload: true },
        orderBy: { createdAt: 'asc' },
      }),
    )
  const dueParts = (id: string) =>
    onJih(async (tx) => {
      const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id }, select: { orderId: true } })
      return tx.orderDuePart.findMany({
        where: { orderId },
        select: { seq: true, purpose: true, amountMinor: true, dueAt: true },
      })
    })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    defaultGroupId = await defaultGroupIdOf(db, JIH)
    // Pay later (BKG-5): Členové by group (test-customer), Jana by the trusted flag; test-customer-watch has neither.
    await onJih(async (tx) => {
      await tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } })
      await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihTrusted }, data: { trustedPayLater: true } })
    })
    // A sever add-on: a foreign id in a jih confirmation (XC-3); the seed gives sever none.
    await inCentre(db, CENTRE_IDS.sever, (tx) =>
      tx.addOn.create({
        data: {
          id: SEVER_ADD_ON,
          centreId: CENTRE_IDS.sever,
          activityId: ACT.severTennis,
          name: 'Balls',
          priceMinor: 300,
          unit: 'per_booking',
          sortOrder: 0,
        },
      }),
    )
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // Every test starts with free courts: the bookings of the previous one are cancelled (no constraint on those).
    await onJih((tx) =>
      tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null },
      }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${BOOKINGS}`, () => {
    it('401 without a token and with a garbage token', async () => {
      await expectSignedIn(app, 'post', url(BOOKINGS))
    })

    it('holds the time as a draft order: lines, charge part until the hold ends, participant, event (201)', async () => {
      const res = await hold('test-customer', squash(1, '19:00')).expect(201)
      const { resource: _resource, ...span } = KURT_1_AT_19
      const bookingId = (res.body as { bookings: { id: string }[] }).bookings[0]?.id ?? ''
      const line = courtLine(court(1), 32000)
      expect(res.body).toEqual({
        orderId: expect.any(String),
        status: 'held',
        ...span,
        bookings: [{ id: expect.any(String), ...KURT_1_AT_19 }],
        holdExpiresAt: '2026-11-10T09:15:00.000Z',
        serverNow: NOW,
        price: {
          currency: 'CZK',
          totalMinor: 32000,
          lines: [line],
          vat: [{ rateBp: 2100, grossMinor: 32000, vatMinor: 5554 }],
          fingerprint: expect.stringMatching(HEX_64),
          courts: [
            {
              resourceId: court(1),
              totalMinor: 32000,
              fingerprint: res.body.price.fingerprint as string,
              lines: [line],
            },
          ],
          checkout: {
            remainderMethods: ['pay_later'],
            payLaterReason: 'group',
            benefitOffers: [],
            passOffers: [],
            voucherAccepted: false,
            credit: null,
          },
          benefit: null,
          discount: null,
          pass: null,
          voucher: null,
          remainderMinor: 32000,
        },
        addOns: [
          { addOnId: RAKETA, name: 'Zapůjčení rakety', unit: 'per_booking', priceMinor: 5000 },
          { addOnId: MICE, name: 'Míče', unit: 'per_booking', priceMinor: 3000 },
        ],
        termsConsent: null,
        pendingPayment: null,
      })
      const accountId = await accountIdOf(db, 'test-customer')
      const self = await onJih((tx) =>
        tx.person.findFirstOrThrow({ where: { customerProfileId: PEOPLE_IDS.jihCustomer, relation: 'self' } }),
      )
      const stored = await booking(bookingId)
      expect(stored).toEqual({
        status: 'held',
        holdExpiresAt: new Date('2026-11-10T09:15:00.000Z'),
        payLater: false,
        version: 0,
        updatedBy: accountId,
        pricingTrace: expect.objectContaining({ v: 1, activityId: ACT.squash, quotedAt: NOW }),
        order: { status: 'open' },
        orderLines: [{ kind: 'court_time', label: null, addOnId: null, quantity: 60, amountMinor: 32000 }],
        events: [
          { kind: 'created', fromStatus: null, toStatus: 'held', actorKind: 'customer', actorAccountId: accountId },
        ],
        participants: [{ personId: self.id }],
      })
      expect(await dueParts(bookingId)).toEqual([
        { seq: 1, purpose: 'charge', amountMinor: 32000, dueAt: new Date('2026-11-10T09:15:00.000Z') },
      ])
    })

    it('rejects undeclared fields: no client status, price, profile, token or expiry (400)', async () => {
      const fields = [
        'bookerProfileId',
        'status',
        'holdExpiresAt',
        'payLater',
        'priceMinor',
        'totalMinor',
        'amountMinor',
        'qrToken',
        'origin',
        'source',
        'cancellationPolicyId',
      ]
      const res = await hold('test-customer', {
        ...squash(1, '19:00'),
        ...Object.fromEntries(fields.map((field) => [field, 1])),
      }).expect(400)
      expect(res.body).toEqual(invalid(fields.map((field) => `property ${field} should not exist`)))
      const empty = await hold('test-customer', {}).expect(400)
      expect(empty.body.details).toEqual([
        'activityId must be a UUID',
        'each value in resourceIds must be a UUID',
        "All resourceIds's elements must be unique",
        'resourceIds must contain no more than 8 elements',
        'resourceIds must contain at least 1 elements',
        'resourceIds must be an array',
        'startsAt and its end must lie in the years 2000-2100.',
        'startsAt must name its offset (Z or ±hh:mm).',
        'startsAt must be a valid ISO 8601 date string',
        'minutes must be an integer number',
        'minutes must not be less than 1',
        'minutes must not be greater than 480',
      ])
    })

    it('answers 409 PROFILE_NOT_FOUND to a profile without its self person (onboarding unfinished), not a 500', async () => {
      const subject = '00000000-0000-4000-8000-00000000f002'
      const account = await db.userAccount.create({ data: { keycloakSubject: subject, email: 'no-self@example.com' } })
      await onJih((tx) =>
        tx.customerProfile.create({
          data: { centreId: JIH, userAccountId: account.id, language: 'cs', trustedPayLater: true },
        }),
      )
      const res = await request(server())
        .post(url(BOOKINGS))
        .set(getAuthHeader('test-customer', { subject }))
        .send(squash(6, '20:00'))
        .expect(409)
      expect(res.body).toEqual(error(409, 'PROFILE_NOT_FOUND', 'You have no profile at this centre yet.'))
      expect(await onJih((tx) => tx.booking.count({ where: { centreId: JIH, status: 'held' } }))).toBe(0)
    })

    it('answers 409 PROFILE_NOT_FOUND to a signed-in caller without a profile at this centre', async () => {
      const res = await request(server())
        .post(url(BOOKINGS))
        .set(getAuthHeader('test-customer', { subject: '00000000-0000-4000-8000-00000000f001' }))
        .send(squash(1, '19:00'))
        .expect(409)
      expect(res.body).toEqual(error(409, 'PROFILE_NOT_FOUND', 'You have no profile at this centre yet.'))
    })

    it('answers 409 ONLINE_PAYMENT_UNAVAILABLE when pay later cannot finish the booking (v1)', async () => {
      const res = await hold('test-customer-watch', squash(1, '19:00')).expect(409)
      expect(res.body).toEqual(
        error(
          409,
          'ONLINE_PAYMENT_UNAVAILABLE',
          'This booking must be paid in advance, and online payment is not available yet; book at the reception.',
        ),
      )
      expect(await onJih((tx) => tx.booking.count({ where: { bookerProfileId: PEOPLE_IDS.jihWatch } }))).toBe(0)
    })

    it('checks the activity, the court, the length and the grid (400 / 404 / 409)', async () => {
      const expectError = async (body: object, status: number, code: string, message: string) => {
        const res = await hold('test-customer', body)
        expect({ status: res.status, body: res.body }).toEqual({ status, body: error(status, code, message) })
      }
      await expectError(
        squash(1, '19:00', 45),
        400,
        'INVALID_BOOKING_LENGTHS',
        'The length is not one this activity offers online.',
      )
      await expectError(
        squash(1, '19:15'),
        400,
        'INVALID_BOOKING_LENGTHS',
        "The start must be on the activity's 30-minute grid.",
      )
      await expectError(
        { ...squash(1, '19:00'), resourceIds: [BADMINTON_KURT_1] },
        400,
        'RESOURCE_NOT_FOR_ACTIVITY',
        'The resource does not serve this activity.',
      )
      const unknown = await hold('test-customer', { ...squash(1, '19:00'), activityId: UNKNOWN_ID }).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
      await onJih((tx) => tx.resource.update({ where: { id: court(6) }, data: { archivedAt: new Date(NOW) } }))
      try {
        await expectError(squash(6, '19:00'), 409, 'CATALOGUE_ITEM_ARCHIVED', 'The resource is archived.')
      } finally {
        await onJih((tx) => tx.resource.update({ where: { id: court(6) }, data: { archivedAt: null } }))
      }
    })

    it('answers 409 SLOT_UNAVAILABLE outside the bookable time: past, beyond the horizon, closed hours', async () => {
      for (const body of [
        squash(1, '09:00', 60, TODAY), // before now
        squash(1, '19:00', 60, addDays(TODAY, 20)), // beyond the 14-day horizon
        squash(1, '21:30'), // past 22:00 closing
        squash(1, '06:00'), // before 7:00 opening
      ]) {
        const res = await hold('test-customer', body)
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: error(409, 'SLOT_UNAVAILABLE', 'This time cannot be booked online.', [court(1)]),
        })
      }
    })

    it('answers 409 SLOT_TAKEN for the same and an overlapping window of an active booking (XC-7 pre-check)', async () => {
      await held('test-customer', squash(2, '19:00'))
      const taken = error(409, 'SLOT_TAKEN', 'Someone else has just booked this time.', [court(2)])
      for (const body of [squash(2, '19:00'), squash(2, '18:30', 60), squash(2, '19:30', 90)]) {
        const res = await hold('test-customer-trusted', body)
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: taken })
      }
      // The window right after is free ([) ranges).
      await held('test-customer-trusted', squash(2, '20:00'))
    })

    it('lets a customer hold several courts at once: both stay held, nothing released, no e-mail', async () => {
      const first = await held('test-customer', squash(1, '17:00'))
      const second = await held('test-customer', squash(2, '17:00'))
      for (const id of [first.id, second.id])
        expect(await booking(id)).toMatchObject({
          status: 'held',
          version: 0,
          order: { status: 'open' },
          events: [{ kind: 'created', toStatus: 'held' }],
        })
      expect(await outbox()).toEqual([])
    })

    it(`answers the ${String(COURT_LIMIT + 1)}th live hold with 409 HOLD_LIMIT_REACHED; a stale one does not count`, async () => {
      // A stale own hold first: it no longer counts toward the cap.
      await held('test-customer', squash(6, '17:00'))
      freezeDate(new Date(Date.parse(NOW) + 16 * MINUTE).toISOString())
      const live = []
      for (let resource = 1; resource <= COURT_LIMIT; resource++)
        live.push(await held('test-customer', squash(resource, '17:00')))
      const res = await hold('test-customer', squash(5, '17:00')).expect(409)
      expect(res.body).toEqual(
        error(409, 'HOLD_LIMIT_REACHED', 'You can hold at most 4 courts at once; book or release the others first.', [
          String(COURT_LIMIT),
        ]),
      )
      for (const hold of live) expect((await booking(hold.id)).status).toBe('held')
      // The cap is per customer: another customer still holds the time.
      await held('test-customer-trusted', squash(5, '17:00'))
    })

    it('frees a place under the cap when the customer releases one of the holds', async () => {
      const live = []
      for (let resource = 1; resource <= COURT_LIMIT; resource++)
        live.push(await held('test-customer', squash(resource, '17:00')))
      await hold('test-customer', squash(5, '17:00')).expect(409)
      await release('test-customer', live[0]?.orderId ?? '').expect(204)
      await held('test-customer', squash(5, '17:00'))
    })

    it('expires a stale hold under a new hold of the same time, e-mailing its booker (design §5.2 step 5)', async () => {
      const stale = await held('test-customer', squash(4, '19:00'))
      freezeDate(new Date(Date.parse(NOW) + 16 * MINUTE).toISOString())
      const fresh = await held('test-customer-trusted', squash(4, '19:00'))
      expect(await booking(stale.id)).toMatchObject({
        status: 'expired',
        order: { status: 'cancelled' },
        events: [
          { kind: 'created' },
          {
            kind: 'status_changed',
            fromStatus: 'held',
            toStatus: 'expired',
            actorKind: 'system',
            actorAccountId: null,
          },
        ],
      })
      expect((await booking(fresh.id)).status).toBe('held')
      expect(await outbox()).toEqual([
        {
          kind: 'booking_expired',
          dedupeKey: `booking_expired:${stale.orderId}`,
          recipientProfileId: PEOPLE_IDS.jihCustomer,
          payload: { orderId: stale.orderId },
        },
      ])
      await onJih((tx) => tx.notificationOutbox.deleteMany())
    })

    it('refuses a customer who owes a fee past due (409 BOOKING_BLOCKED_DEBT) or cancelled late too often', async () => {
      await onJih(async (tx) => {
        const debt = await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihDebt,
          activityId: ACT.squash,
          resourceId: court(5),
          startsAt: jihAt('2026-11-05', '08:00'),
          endsAt: jihAt('2026-11-05', '08:30'),
          status: 'no_show',
        })
        await postFixtureDebt(
          tx,
          await tx.orderDuePart.create({
            data: {
              centreId: JIH,
              orderId: debt.orderId,
              seq: 1,
              purpose: 'fee',
              amountMinor: 15000,
              dueAt: jihAt('2026-11-05', '08:30'),
            },
          }),
          debt.bookingId,
        )
        await tx.centreSettings.updateMany({ data: { lateCancelLimitCount: 2, lateCancelDepositMinor: 100000 } })
        for (const day of ['2026-10-20', '2026-09-30']) {
          const late = await ownerBooking(tx, {
            centreId: JIH,
            profileId: PEOPLE_IDS.jihLimited,
            activityId: ACT.squash,
            resourceId: court(5),
            startsAt: jihAt(day, '18:00'),
            endsAt: jihAt(day, '19:00'),
            status: 'cancelled',
          })
          await tx.bookingEvent.create({
            data: {
              centreId: JIH,
              bookingId: late.bookingId,
              kind: 'status_changed',
              fromStatus: 'confirmed_unpaid',
              toStatus: 'cancelled',
              actorKind: 'customer',
              limitStrike: true,
            },
          })
        }
        await tx.customerProfile.updateMany({
          where: { id: { in: [PEOPLE_IDS.jihDebt, PEOPLE_IDS.jihLimited] } },
          data: { trustedPayLater: true },
        })
      })
      try {
        const debt = await hold('test-customer-debt', squash(5, '19:00')).expect(409)
        expect(debt.body).toMatchObject({ code: 'BOOKING_BLOCKED_DEBT', details: ['15000'] })
        const limited = await hold('test-customer-limited', squash(5, '19:00')).expect(409)
        expect(limited.body).toMatchObject({ code: 'BOOKING_BLOCKED_LIMIT', details: ['2', '100000'] })
      } finally {
        await onJih(async (tx) => {
          await tx.centreSettings.updateMany({ data: { lateCancelLimitCount: 0, lateCancelDepositMinor: 0 } })
          await clearCentreLedger(tx, JIH)
          await tx.orderDuePart.deleteMany({ where: { purpose: 'fee' } })
        })
      }
    })

    it('refuses a customer staff blocked here first (409 BOOKING_BLOCKED, no reason); their other centre is untouched', async () => {
      const unblock = () =>
        onJih((tx) =>
          tx.customerProfile.update({
            where: { id: PEOPLE_IDS.jihBlocked },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      await onJih(async (tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihBlocked },
          data: {
            blockedAt: new Date(NOW),
            blockReason: 'Opakované neplacení',
            blockedByStaffId: (await tx.staffMember.findFirstOrThrow({ select: { id: true } })).id,
          },
        }),
      )
      try {
        const blocked = await hold('test-customer-blocked', squash(5, '19:00')).expect(409)
        expect(blocked.body).toEqual({
          statusCode: 409,
          code: 'BOOKING_BLOCKED',
          message: 'Online booking is paused for you at this centre: please book at the reception.',
        })
        const sever = await request(server())
          .post(centreUrl('sever', BOOKINGS))
          .set(as('test-customer-blocked'))
          .send({ ...squash(1, '10:00'), activityId: ACT.severTennis, resourceIds: [SEVER_COURT] })
        // Past eligibility: without pay later the hold stops at the payment step after it (online payment comes later).
        const pastEligibility = { status: 409, code: 'ONLINE_PAYMENT_UNAVAILABLE' }
        expect({ status: sever.status, code: sever.body.code }).toEqual(pastEligibility)
        await unblock()
        const unblocked = await hold('test-customer-blocked', squash(5, '19:00'))
        expect({ status: unblocked.status, code: unblocked.body.code }).toEqual(pastEligibility)
      } finally {
        await unblock()
      }
    })

    it('maps the exclusion violation of a booking write to 409 SLOT_TAKEN (23P01, mapped by the model written)', async () => {
      const window = {
        centreId: JIH,
        profileId: PEOPLE_IDS.jihCustomer,
        activityId: ACT.squash,
        resourceId: court(6),
        startsAt: jihAt(D, '10:00'),
        endsAt: jihAt(D, '11:00'),
        status: 'confirmed_unpaid' as const,
      }
      const { bookingId } = await onJih((tx) => ownerBooking(tx, window))
      const taken = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { startsAt: true, endsAt: true } }),
      )
      // The overlap is the point: the second insert asks for the first one's time and must not move off it.
      const violation = await onJih((tx) => ownerBooking(tx, { ...window, ...taken, exactSlot: true })).catch(
        (err: unknown) => err,
      )
      expect(() => rethrowBookingOverlap(violation)).toThrow(
        expect.objectContaining({ code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }),
      )
      const other = new Error('boom')
      expect(() => rethrowBookingOverlap(other)).toThrow(other)
    })

    it('answers 404 for another centre ids in the body (XC-3)', async () => {
      const res = await hold('test-customer', { ...squash(1, '19:00'), resourceIds: [SEVER_COURT] }).expect(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
      const activity = await hold('test-customer', { ...squash(1, '19:00'), activityId: ACT.severTennis }).expect(404)
      expect(activity.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe(`[POST] ${confirmOf(':orderId')}`, () => {
    it('401 without a token and with a garbage token', async () => {
      await expectSignedIn(app, 'post', url(confirmOf(UNKNOWN_ID)))
    })

    it('confirms with pay later: re-quoted lines with add-ons, charge due at the end, event, e-mail row (200)', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      const priced = await price('test-customer', squash(1, '19:00'), {
        addOns: [{ addOnId: RAKETA, quantity: 1 }],
      }).expect(200)
      const res = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(priced.body.fingerprint as string, {
          addOns: [{ bookingId: heldBooking.id, addOnId: RAKETA, quantity: 1 }],
        }),
      ).expect(200)
      const payment = { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 37000 }
      expect(res.body).toEqual({
        orderId: heldBooking.orderId,
        bookings: [
          {
            id: heldBooking.id,
            status: 'confirmed_unpaid',
            orderId: heldBooking.orderId,
            siblings: [],
            ...KURT_1_AT_19,
            participants: [{ firstName: 'Jana', lastName: 'Nováková' }],
            lines: [
              courtLine(court(1), 32000),
              {
                kind: 'add_on',
                label: 'Zapůjčení rakety',
                addOnId: RAKETA,
                resourceId: court(1),
                quantity: 1,
                unitPriceMinor: 5000,
                amountMinor: 5000,
                vatRateBp: 2100,
                startsAt: null,
                endsAt: null,
              },
            ],
            totalMinor: 37000,
            payment,
            fee: null,
            // Pay later is due at the end: nothing is past due yet.
            owedMinor: 0,
            benefit: null,
            qrToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
            // T5: jih's default policy here (no tiers, no-show 0 %): cancelling is free.
            cancellation: {
              allowed: true,
              reason: null,
              tiers: [],
              noShow: { feeKind: 'percent', feeValue: 0 },
              feeMinor: 0,
              refundMinor: 0,
              refundSplit: {
                gatewayMinor: 0,
                cashMinor: 0,
                terminalMinor: 0,
                voucherMinor: 0,
                creditMinor: 0,
                importedMinor: 0,
              },
              passUsesReturned: 0,
              passUsesKept: 0,
              refundTarget: 'credit',
              becomesDebt: false,
              freeUntil: null,
            },
            emailQueued: true,
            passUse: null,
            voucherMinor: 0,
            creditMinor: 0,
            gatewayMinor: 0,
            orderPayableMinor: 37000,
            orderCreditDrawMinor: 0,
          },
        ],
        totalMinor: 37000,
        payment,
        benefit: null,
        emailQueued: true,
      })
      const accountId = await accountIdOf(db, 'test-customer')
      expect(await booking(heldBooking.id)).toMatchObject({
        status: 'confirmed_unpaid',
        holdExpiresAt: null,
        payLater: true,
        version: 1,
        order: { status: 'open' },
        orderLines: [
          { kind: 'court_time', amountMinor: 32000 },
          { kind: 'add_on', label: 'Zapůjčení rakety', addOnId: RAKETA, quantity: 1, amountMinor: 5000 },
        ],
        events: [
          { kind: 'created' },
          {
            kind: 'status_changed',
            fromStatus: 'held',
            toStatus: 'confirmed_unpaid',
            actorKind: 'customer',
            actorAccountId: accountId,
          },
        ],
      })
      expect(await dueParts(heldBooking.id)).toEqual([
        { seq: 1, purpose: 'charge', amountMinor: 37000, dueAt: new Date('2026-11-12T19:00:00.000Z') },
      ])
      expect(await outbox()).toEqual([
        {
          kind: 'booking_confirmed',
          dedupeKey: `booking_confirmed:${heldBooking.orderId}`,
          recipientProfileId: PEOPLE_IDS.jihCustomer,
          payload: { orderId: heldBooking.orderId },
        },
      ])
      // Confirmed is not held: a second confirmation and a release answer 409, the lines stay (PRC-7).
      const again = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(priced.body.fingerprint as string),
      ).expect(409)
      expect(again.body).toEqual(
        error(409, 'BOOKING_NOT_HELD', 'The booking is no longer held: it was confirmed or released.'),
      )
      await release('test-customer', heldBooking.orderId).expect(409)
      expect((await booking(heldBooking.id)).orderLines).toHaveLength(2)
      await onJih((tx) => tx.notificationOutbox.deleteMany())
    })

    it("answers 404 for another customer's booking and an unknown id, never 403 (XC-3)", async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      for (const [identity, id] of [
        ['test-customer-trusted', heldBooking.orderId],
        ['test-customer', UNKNOWN_ID],
      ] as const) {
        const res = await confirm(identity, id, confirmBody(heldBooking.price.fingerprint)).expect(404)
        expect(res.body).toEqual(ORDER_NOT_FOUND)
      }
      // Another centre's host with this booking's id: the caller's sever profile has no such booking (RLS).
      const sever = (method: 'post' | 'delete', path: string) =>
        request(server())[method](centreUrl('sever', path)).set(getAuthHeader('test-customer'))
      const foreign = await sever('post', confirmOf(heldBooking.orderId))
        .send(confirmBody(heldBooking.price.fingerprint))
        .expect(404)
      expect(foreign.body).toEqual(ORDER_NOT_FOUND)
      await sever('delete', holdOf(heldBooking.orderId)).expect(404)
      // A foreign add-on in the body is as unknown as a made-up one.
      const addOn = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(heldBooking.price.fingerprint, {
          addOns: [{ bookingId: heldBooking.id, addOnId: SEVER_ADD_ON, quantity: 1 }],
        }),
      ).expect(404)
      expect(addOn.body).toEqual(error(404, 'NOT_FOUND', 'An add-on of the quote was not found.'))
      expect((await booking(heldBooking.id)).status).toBe('held')
    })

    it('rejects undeclared fields and a malformed fingerprint (400)', async () => {
      const fields = [
        'totalMinor',
        'status',
        'bookerProfileId',
        'holdExpiresAt',
        'payLater',
        'priceMinor',
        'amountMinor',
        'qrToken',
        'origin',
        'source',
        'cancellationPolicyId',
      ]
      const res = await confirm('test-customer', UNKNOWN_ID, {
        ...confirmBody('nope'),
        ...Object.fromEntries(fields.map((field) => [field, 1])),
      }).expect(400)
      expect(res.body).toEqual(
        invalid([
          ...fields.map((field) => `property ${field} should not exist`),
          'expectedFingerprint must be 64 lower-case hex digits.',
        ]),
      )
      // Paying has its own route (payments design §4).
      const method = await confirm('test-customer', UNKNOWN_ID, confirmBody('0'.repeat(64), { remainder: 'gateway' }))
      expect(method.status).toBe(409)
      expect((method.body as { code: string }).code).toBe('PAYMENT_METHOD_UNAVAILABLE')
    })

    it('answers 409 HOLD_EXPIRED once the hold ran out, even before the sweep', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      freezeDate(new Date(Date.parse(NOW) + 15 * MINUTE).toISOString())
      const res = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(heldBooking.price.fingerprint),
      ).expect(409)
      expect(res.body).toEqual(HOLD_EXPIRED)
    })

    it('answers 409 HOLD_EXPIRED after the sweep wrote it, and BOOKING_NOT_HELD for a released hold', async () => {
      const timedOut = await held('test-customer', squash(1, '19:00'))
      const later = new Date(Date.parse(NOW) + 16 * MINUTE)
      await app
        .get(TenantDb)
        .run(JIH, (tx) =>
          app.get(HoldExpiryService).expireBatch(tx, { id: JIH, timezone: 'Europe/Prague' }, later, 200),
        )
      expect((await booking(timedOut.id)).status).toBe('expired')
      const swept = await confirm('test-customer', timedOut.orderId, confirmBody(timedOut.price.fingerprint)).expect(
        409,
      )
      expect(swept.body).toEqual(HOLD_EXPIRED)
      const released = await held('test-customer', squash(2, '19:00'))
      await release('test-customer', released.orderId).expect(204)
      const gone = await confirm('test-customer', released.orderId, confirmBody(released.price.fingerprint)).expect(409)
      expect(gone.body).toEqual(NOT_HELD)
      await onJih((tx) => tx.notificationOutbox.deleteMany())
    })

    it('answers 409 PAYMENT_METHOD_UNAVAILABLE when pay later no longer applies at confirmation', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      await onJih((tx) =>
        tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: false } }),
      )
      try {
        const res = await confirm(
          'test-customer',
          heldBooking.orderId,
          confirmBody(heldBooking.price.fingerprint),
        ).expect(409)
        expect(res.body).toEqual(
          error(409, 'PAYMENT_METHOD_UNAVAILABLE', 'This payment method is not available for this booking.'),
        )
      } finally {
        await onJih((tx) =>
          tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } }),
        )
      }
    })

    it('accepts only add-ons offered online (400 ADD_ON_NOT_OFFERED)', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      await onJih((tx) => tx.addOn.update({ where: { id: MICE }, data: { onlineEnabled: false } }))
      try {
        const res = await confirm(
          'test-customer',
          heldBooking.orderId,
          confirmBody(heldBooking.price.fingerprint, {
            addOns: [{ bookingId: heldBooking.id, addOnId: MICE, quantity: 1 }],
          }),
        ).expect(400)
        expect(res.body).toEqual(error(400, 'ADD_ON_NOT_OFFERED', 'The add-on is offered at the reception only.'))
      } finally {
        await onJih((tx) => tx.addOn.update({ where: { id: MICE }, data: { onlineEnabled: true } }))
      }
    })

    it('asks for a bumped terms version at checkout and records the consent (source checkout)', async () => {
      await onJih((tx) => tx.centreSite.updateMany({ data: { termsVersion: 2 } }))
      try {
        const res = await hold('test-customer', squash(1, '19:00')).expect(201)
        expect(res.body.termsConsent).toEqual({ version: 2 })
        const fingerprint = res.body.price.fingerprint as string
        const refused = await confirm('test-customer', res.body.orderId as string, confirmBody(fingerprint)).expect(409)
        expect(refused.body).toEqual(
          error(409, 'TERMS_CONSENT_REQUIRED', 'The centre has new terms to accept first.', ['2']),
        )
        await confirm(
          'test-customer',
          res.body.orderId as string,
          confirmBody(fingerprint, { acceptTermsVersion: 1 }),
        ).expect(409)
        await confirm(
          'test-customer',
          res.body.orderId as string,
          confirmBody(fingerprint, { acceptTermsVersion: 2 }),
        ).expect(200)
        const consent = await onJih((tx) =>
          tx.consentRecord.findFirstOrThrow({
            where: { customerProfileId: PEOPLE_IDS.jihCustomer, kind: 'terms' },
            orderBy: { id: 'desc' },
            select: { granted: true, source: true, termsVersion: true },
          }),
        )
        expect(consent).toEqual({ granted: true, source: 'checkout', termsVersion: 2 })
        // Accepted once: the next hold asks nothing.
        const next = await hold('test-customer', squash(2, '19:00')).expect(201)
        expect(next.body.termsConsent).toBeNull()
      } finally {
        await onJih(async (tx) => {
          await tx.centreSite.updateMany({ data: { termsVersion: 1 } })
          await tx.notificationOutbox.deleteMany()
        })
      }
    })

    it('loses a race to a concurrent writer with 409, never 404, and rolls the replaced draft back', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      const orders = app.get(OrdersService)
      const replaceDraft = orders.replaceDraft.bind(orders)
      const priced = await price('test-customer', squash(1, '19:00'), { addOns: [{ addOnId: RAKETA, quantity: 1 }] })
      // A writer that changes the booking between the confirmation's read and its version-checked update.
      jest.spyOn(orders, 'replaceDraft').mockImplementationOnce(async (tx, orderId, input) => {
        await tx.booking.updateMany({ where: { orderId }, data: { version: { increment: 1 } } })
        return replaceDraft(tx, orderId, input)
      })
      const raced = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(priced.body.fingerprint as string, {
          addOns: [{ bookingId: heldBooking.id, addOnId: RAKETA, quantity: 1 }],
        }),
      ).expect(409)
      expect(raced.body).toEqual(NOT_HELD)
      expect(await booking(heldBooking.id)).toMatchObject({
        status: 'held',
        version: 0,
        orderLines: [{ kind: 'court_time', amountMinor: 32000 }],
        events: [{ kind: 'created' }],
      })
      expect(await outbox()).toEqual([])
      // A sweep that expired it in between: the loser re-reads the row and says why (HOLD_EXPIRED, not NOT_HELD).
      jest.spyOn(orders, 'replaceDraft').mockImplementationOnce(async (tx, orderId, input) => {
        await tx.booking.updateMany({ where: { orderId }, data: { status: 'expired', version: { increment: 1 } } })
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId: heldBooking.id,
            kind: 'status_changed',
            fromStatus: 'held',
            toStatus: 'expired',
            actorKind: 'system',
          },
        })
        return replaceDraft(tx, orderId, input)
      })
      const swept = await confirm(
        'test-customer',
        heldBooking.orderId,
        confirmBody(priced.body.fingerprint as string, {
          addOns: [{ bookingId: heldBooking.id, addOnId: RAKETA, quantity: 1 }],
        }),
      ).expect(409)
      expect(swept.body).toEqual(HOLD_EXPIRED)
    })

    it('answers 409 PRICE_CHANGED after a superseding list, and keeps a confirmed booking at its price (PRC-7)', async () => {
      const admin = (method: 'post', path: string, body?: object) =>
        request(server())
          [method](url(`/${PRICING_PATH}/${PRICE_LISTS_PATH}${path}`))
          .set(getAuthHeader('test-centre-admin'))
          .send(body)
      const list = (amountMinor: number, validFrom: string, supersedesId: string | null) => ({
        activityId: ACT.badminton,
        supersedesId,
        name: 'Badminton',
        validFrom,
        validTo: null,
        unit: 'per_hour',
        vatRateBp: 2100,
        surfaceFilter: null,
        indoorFilter: null,
        rows: [
          {
            weekdays: [1, 2, 3, 4, 5, 6, 7],
            publicHoliday: false,
            startMinute: 420,
            endMinute: 1320,
            cells: [{ groupId: defaultGroupId, amountMinor }],
          },
        ],
        surcharges: [],
      })
      const publish = async (body: object): Promise<string> => {
        const created = await admin('post', '', body).expect(201)
        await admin('post', `/${created.body.id as string}/${PUBLISH_PATH}`).expect(200)
        return created.body.id as string
      }
      await onJih((tx) => tx.activity.update({ where: { id: ACT.badminton }, data: { payLaterAllowed: true } }))
      const first = await publish(list(30000, TODAY, null))
      const badminton = (time: string, resource = BADMINTON_KURT_1): HoldBody => ({
        activityId: ACT.badminton,
        resourceIds: [resource],
        startsAt: jihAt(D, time).toISOString(),
        minutes: 60,
      })
      const confirmed = await held('test-customer-watch', badminton('10:00'))
      await confirm('test-customer-watch', confirmed.orderId, confirmBody(confirmed.price.fingerprint)).expect(200)
      const pending = await held('test-customer', badminton('12:00'))
      expect(pending.price.totalMinor).toBe(30000)

      await publish(list(35000, addDays(TODAY, 1), first))
      const changed = await confirm('test-customer', pending.orderId, confirmBody(pending.price.fingerprint)).expect(
        409,
      )
      const now = await price('test-customer', badminton('12:00')).expect(200)
      expect(now.body.totalMinor).toBe(35000)
      expect(changed.body).toEqual(
        error(409, 'PRICE_CHANGED', 'The price has changed since it was shown.', [
          '35000',
          now.body.fingerprint as string,
        ]),
      )
      // The shown price is the charged price: confirming the new fingerprint charges 350.
      const ok = await confirm('test-customer', pending.orderId, confirmBody(now.body.fingerprint as string)).expect(
        200,
      )
      expect(ok.body.totalMinor).toBe(35000)
      // PRC-7: the booking confirmed before the change keeps its lines.
      expect((await booking(confirmed.id)).orderLines).toEqual([
        { kind: 'court_time', label: null, addOnId: null, quantity: 60, amountMinor: 30000 },
      ])
      await onJih(async (tx) => {
        await tx.activity.update({ where: { id: ACT.badminton }, data: { payLaterAllowed: false } })
        await tx.notificationOutbox.deleteMany()
      })
    })
  })

  describe(`[DELETE] ${holdOf(':orderId')}`, () => {
    it('401 without a token and with a garbage token', async () => {
      await expectSignedIn(app, 'delete', url(holdOf(UNKNOWN_ID)))
    })

    it('releases an own hold (204): expired, hold_released, order cancelled, no e-mail; idempotent', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      await release('test-customer', heldBooking.orderId).expect(204)
      expect(await booking(heldBooking.id)).toMatchObject({
        status: 'expired',
        order: { status: 'cancelled' },
        events: [{ kind: 'created' }, { kind: 'hold_released', fromStatus: 'held', toStatus: 'expired' }],
      })
      await release('test-customer', heldBooking.orderId).expect(204)
      expect((await booking(heldBooking.id)).events).toHaveLength(2)
      expect(await outbox()).toEqual([])
    })

    it('releases a stale hold too, and answers 404 for another customer and an unknown id', async () => {
      const heldBooking = await held('test-customer', squash(1, '19:00'))
      await release('test-customer-trusted', heldBooking.orderId).expect(404)
      await release('test-customer', UNKNOWN_ID).expect(404)
      freezeDate(new Date(Date.parse(NOW) + 20 * MINUTE).toISOString())
      await release('test-customer', heldBooking.orderId).expect(204)
      expect((await booking(heldBooking.id)).events.map((event) => event.kind)).toEqual(['created', 'hold_released'])
    })
  })

  describe('multi-court orders (design §18)', () => {
    const order = (orderId: string) =>
      onJih((tx) =>
        tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: {
            status: true,
            bookings: {
              select: { id: true, resourceId: true, status: true, qrToken: true, holdExpiresAt: true },
              orderBy: { resource: { sortOrder: 'asc' } },
            },
            lines: { select: { bookingId: true, kind: true, amountMinor: true }, orderBy: { id: 'asc' } },
            dueParts: { select: { seq: true, purpose: true, amountMinor: true, dueAt: true } },
          },
        }),
      )
    const setLimits = (centre: number, groups: Record<string, number | null>) =>
      onJih(async (tx) => {
        await tx.centreSettings.updateMany({ data: { maxCourtsAtOnce: centre } })
        for (const [id, maxCourtsAtOnce] of Object.entries(groups))
          await tx.customerGroup.update({ where: { id }, data: { maxCourtsAtOnce } })
      })
    const resetLimits = () =>
      setLimits(COURT_LIMIT, { [PRICING_IDS.groups.clenove]: null, [PRICING_IDS.groups.studenti]: null })
    const limitReached = (limit: number) =>
      error(
        409,
        'HOLD_LIMIT_REACHED',
        `You can hold at most ${String(limit)} courts at once; book or release the others first.`,
        [String(limit)],
      )
    const counts = () => onJih(async (tx) => ({ orders: await tx.order.count(), bookings: await tx.booking.count() }))

    afterEach(async () => {
      await resetLimits()
      await onJih((tx) => tx.notificationOutbox.deleteMany())
    })

    it('holds 2 courts atomically: one order, a booking per court in display order, lines per booking, one part', async () => {
      // Requested in reverse: the order lists them in display order.
      const res = await hold('test-customer', squashOn([3, 2], '19:00')).expect(201)
      const body = res.body as { orderId: string; bookings: { id: string; resource: { id: string } }[] }
      expect(body.bookings.map((b) => b.resource.id)).toEqual([court(2), court(3)])
      const [k2, k3] = body.bookings.map((b) => b.id)
      const one = (n: number) => courtLine(court(n), 32000)
      expect(res.body.price).toEqual({
        currency: 'CZK',
        totalMinor: 64000,
        lines: [one(2), one(3)],
        vat: [{ rateBp: 2100, grossMinor: 64000, vatMinor: 11108 }],
        fingerprint: expect.stringMatching(HEX_64),
        courts: [
          { resourceId: court(2), totalMinor: 32000, fingerprint: expect.stringMatching(HEX_64), lines: [one(2)] },
          { resourceId: court(3), totalMinor: 32000, fingerprint: expect.stringMatching(HEX_64), lines: [one(3)] },
        ],
        checkout: {
          remainderMethods: ['pay_later'],
          payLaterReason: 'group',
          benefitOffers: [],
          passOffers: [],
          voucherAccepted: false,
          credit: null,
        },
        benefit: null,
        discount: null,
        pass: null,
        voucher: null,
        remainderMinor: 64000,
      })
      // The order fingerprint is the price check's for the same courts (design §18.3).
      const priced = await request(server())
        .post(url(PRICE))
        .set(as('test-customer'))
        .send({
          activityId: ACT.squash,
          startsAt: jihAt(D, '19:00').toISOString(),
          minutes: 60,
          courts: [
            { resourceId: court(3), addOns: [] },
            { resourceId: court(2), addOns: [] },
          ],
        })
        .expect(200)
      expect(priced.body.fingerprint).toBe(res.body.price.fingerprint)
      const stored = await order(body.orderId)
      expect(stored).toEqual({
        status: 'open',
        bookings: [
          expect.objectContaining({ id: k2, resourceId: court(2), status: 'held' }),
          expect.objectContaining({ id: k3, resourceId: court(3), status: 'held' }),
        ],
        lines: [
          { bookingId: k2, kind: 'court_time', amountMinor: 32000 },
          { bookingId: k3, kind: 'court_time', amountMinor: 32000 },
        ],
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 64000, dueAt: new Date('2026-11-10T09:15:00.000Z') }],
      })
      expect(new Set(stored.bookings.map((b) => b.qrToken)).size).toBe(2)
    })

    it('holds 4 courts at once up to the limit, and refuses any court already taken with nothing written', async () => {
      const four = await held('test-customer', squashOn([1, 2, 3, 4], '17:00'))
      expect(four.bookings).toHaveLength(4)
      await release('test-customer', four.orderId).expect(204)
      await held('test-customer-trusted', squash(5, '19:00'))
      const before = await counts()
      const res = await hold('test-customer', squashOn([4, 5, 6], '19:00')).expect(409)
      expect(res.body).toEqual(error(409, 'SLOT_TAKEN', 'Someone else has just booked this time.', [court(5)]))
      expect(await counts()).toEqual(before)
    })

    it('maps an overlap on any insert to SLOT_TAKEN naming that court, and writes nothing (23P01 rollback)', async () => {
      const before = await counts()
      // The pre-check misses a booking another transaction commits in between: the exclusion constraint catches it.
      const orders = app.get(OrdersService)
      jest.spyOn(orders, 'createDraft').mockImplementationOnce(async (tx, input) => {
        await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihTrusted,
          activityId: ACT.squash,
          resourceId: court(3),
          startsAt: jihAt(D, '19:00'),
          endsAt: jihAt(D, '20:00'),
          status: 'confirmed_unpaid',
          // The hold's own insert must hit this row, so it keeps the hold's time.
          exactSlot: true,
        })
        return OrdersService.prototype.createDraft.call(orders, tx, input)
      })
      const res = await hold('test-customer', squashOn([2, 3], '19:00')).expect(409)
      expect(res.body).toEqual(error(409, 'SLOT_TAKEN', 'Someone else has just booked this time.', [court(3)]))
      expect(await counts()).toEqual(before)
    })

    it('answers HOLD_LIMIT_REACHED by the effective limit: the centre 2 for Jana, Členové 4 for test-customer', async () => {
      await setLimits(2, { [PRICING_IDS.groups.clenove]: 4, [PRICING_IDS.groups.studenti]: 3 })
      // Jana is in no group: the centre's 2.
      const jana = await hold('test-customer-trusted', squashOn([1, 2, 3], '19:00')).expect(409)
      expect(jana.body).toEqual(limitReached(2))
      await held('test-customer-trusted', squashOn([1, 2], '19:00'))
      // test-customer holds Studenti (3) and Členové (4): the most permissive, 4. Live 2 + 3 new > 4.
      await held('test-customer', squashOn([1, 2], '17:00'))
      const over = await hold('test-customer', squashOn([3, 4, 5], '17:00')).expect(409)
      expect(over.body).toEqual(limitReached(4))
      await held('test-customer', squashOn([3, 4], '17:00'))
      expect(await onJih((tx) => tx.booking.count({ where: { status: 'held' } }))).toBe(6)
    })

    it('ignores the override of an archived group and of a revoked membership', async () => {
      await setLimits(2, { [PRICING_IDS.groups.clenove]: 4 })
      const three = squashOn([1, 2, 3], '19:00')
      const trusted = (trustedPayLater: boolean) =>
        onJih((tx) => tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihCustomer }, data: { trustedPayLater } }))
      // Pay later by trust, so the Členové group's own pay later does not decide the answer.
      await trusted(true)
      await onJih((tx) =>
        tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { archivedAt: new Date(NOW) } }),
      )
      try {
        expect((await hold('test-customer', three).expect(409)).body).toEqual(limitReached(2))
      } finally {
        await onJih((tx) =>
          tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { archivedAt: null } }),
        )
      }
      const where = { customerProfileId: PEOPLE_IDS.jihCustomer, groupId: PRICING_IDS.groups.clenove }
      await onJih((tx) => tx.customerGroupMembership.updateMany({ where, data: { revokedAt: new Date(NOW) } }))
      try {
        expect((await hold('test-customer', three).expect(409)).body).toEqual(limitReached(2))
      } finally {
        await onJih((tx) => tx.customerGroupMembership.updateMany({ where, data: { revokedAt: null } }))
        await trusted(false)
      }
      await held('test-customer', three)
    })

    it('counts only memberships valid on the date of play', async () => {
      await setLimits(2, { [PRICING_IDS.groups.studenti]: 3 })
      const membership = await onJih((tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: JIH,
            groupId: PRICING_IDS.groups.studenti,
            customerProfileId: PEOPLE_IDS.jihTrusted,
            source: 'manual',
            validFrom: new Date('2026-11-13T00:00:00.000Z'),
          },
        }),
      )
      try {
        const before = await hold('test-customer-trusted', squashOn([1, 2, 3], '19:00')).expect(409)
        expect(before.body).toEqual(limitReached(2))
        await held('test-customer-trusted', squashOn([1, 2, 3], '19:00', 60, '2026-11-13'))
      } finally {
        await onJih((tx) => tx.customerGroupMembership.delete({ where: { id: membership.id } }))
      }
    })

    describe('each court at its own time (owner 2026-10-30)', () => {
      const item = (n: number, time: string, minutes = 60, date = D) => ({
        resourceId: court(n),
        startsAt: jihAt(date, time).toISOString(),
        minutes,
      })
      const itemsHold = (identity: TestUsername, items: object[]) => hold(identity, { activityId: ACT.squash, items })

      it('holds K2 at 19:00 for 90 min and K3 at 18:00 as one order; the price check agrees; confirm is due at the last end', async () => {
        const res = await itemsHold('test-customer', [item(3, '18:00'), item(2, '19:00', 90)]).expect(201)
        const body = res.body as {
          orderId: string
          bookings: { id: string; resource: { id: string }; startsAt: string; minutes: number }[]
          price: { totalMinor: number; fingerprint: string }
        }
        expect(body.bookings.map((b) => [b.resource.id, b.startsAt, b.minutes])).toEqual([
          [court(2), jihAt(D, '19:00').toISOString(), 90],
          [court(3), jihAt(D, '18:00').toISOString(), 60],
        ])
        expect(body.price.totalMinor).toBe(48000 + 32000)
        const priced = await request(server())
          .post(url(PRICE))
          .set(as('test-customer'))
          .send({
            activityId: ACT.squash,
            startsAt: jihAt(D, '18:00').toISOString(),
            minutes: 60,
            courts: [
              { resourceId: court(3), addOns: [] },
              { resourceId: court(2), addOns: [], startsAt: jihAt(D, '19:00').toISOString(), minutes: 90 },
            ],
          })
          .expect(200)
        expect({ total: priced.body.totalMinor, fingerprint: priced.body.fingerprint }).toEqual({
          total: body.price.totalMinor,
          fingerprint: body.price.fingerprint,
        })
        // The same courts at one time are another order fingerprint: each court's time is covered.
        const sameTime = await request(server())
          .post(url(PRICE))
          .set(as('test-customer'))
          .send({
            activityId: ACT.squash,
            startsAt: jihAt(D, '18:00').toISOString(),
            minutes: 60,
            courts: [
              { resourceId: court(2), addOns: [] },
              { resourceId: court(3), addOns: [] },
            ],
          })
          .expect(200)
        expect(sameTime.body.fingerprint).not.toBe(body.price.fingerprint)
        const confirmed = await confirm('test-customer', body.orderId, confirmBody(body.price.fingerprint)).expect(200)
        expect(confirmed.body.totalMinor).toBe(80000)
        // My bookings: each court its own card and time, naming the other court of the order (§18.6).
        const [k2, k3] = body.bookings.map((b) => b.id)
        const detail = await request(server())
          .get(url(`/${MY_BOOKINGS_PATH}/${k2 ?? ''}`))
          .set(as('test-customer'))
          .expect(200)
        expect({ minutes: detail.body.minutes, siblings: detail.body.siblings }).toEqual({
          minutes: 90,
          siblings: [{ id: k3, resourceName: 'Kurt 3' }],
        })
        expect((await order(body.orderId)).dueParts).toEqual([
          { seq: 1, purpose: 'charge', amountMinor: 80000, dueAt: jihAt(D, '20:30') },
        ])
      })

      it('validates each court on its own: taken, unbookable, length, grid, one day, one form', async () => {
        await held('test-customer-trusted', squash(2, '19:00'))
        const before = await counts()
        const taken = await itemsHold('test-customer', [item(3, '19:00'), item(2, '18:30')]).expect(409)
        expect(taken.body).toEqual(error(409, 'SLOT_TAKEN', 'Someone else has just booked this time.', [court(2)]))
        const closed = await itemsHold('test-customer', [item(3, '21:30'), item(4, '20:00')]).expect(409)
        expect(closed.body).toEqual(error(409, 'SLOT_UNAVAILABLE', 'This time cannot be booked online.', [court(3)]))
        const length = await itemsHold('test-customer', [item(3, '19:00'), item(4, '19:00', 45)]).expect(400)
        expect(length.body.code).toBe('INVALID_BOOKING_LENGTHS')
        const grid = await itemsHold('test-customer', [item(3, '19:15')]).expect(400)
        expect(grid.body.code).toBe('INVALID_BOOKING_LENGTHS')
        const days = await itemsHold('test-customer', [item(3, '19:00'), item(4, '19:00', 60, addDays(D, 1))]).expect(
          400,
        )
        expect(days.body).toEqual(
          error(400, 'VALIDATION_FAILED', 'Every court of one order is booked on the same day.'),
        )
        const both = await hold('test-customer', { ...squash(3, '19:00'), items: [item(4, '19:00')] }).expect(400)
        expect(both.body).toEqual(invalid(['items must be sent without resourceIds, startsAt and minutes.']))
        const dup = await itemsHold('test-customer', [item(3, '18:00'), item(3, '20:00')]).expect(400)
        expect(dup.body).toEqual(invalid(["All items's elements must be unique"]))
        expect(await counts()).toEqual(before)
        // A court free at its own time is held even though another court is taken at a different time.
        await itemsHold('test-customer', [item(2, '20:00'), item(3, '19:00')]).expect(201)
      })

      it('counts every item as a court against the limit', async () => {
        await setLimits(2, {})
        const res = await itemsHold('test-customer-trusted', [
          item(1, '18:00'),
          item(2, '19:00'),
          item(3, '20:00'),
        ]).expect(409)
        expect(res.body).toEqual(limitReached(2))
      })
    })

    it('rejects duplicate, too many and no courts, and the removed resourceId (400)', async () => {
      const body = squash(1, '19:00')
      const expectDetails = async (sent: object, details: string[]) => {
        const res = await hold('test-customer', sent).expect(400)
        expect(res.body).toEqual(invalid(details))
      }
      await expectDetails({ ...body, resourceIds: [court(1), court(1).toUpperCase()] }, [
        "All resourceIds's elements must be unique",
      ])
      await expectDetails({ ...body, resourceIds: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(court) }, [
        'resourceIds must contain no more than 8 elements',
      ])
      await expectDetails({ ...body, resourceIds: [] }, ['resourceIds must contain at least 1 elements'])
      await expectDetails({ ...body, resourceId: court(1) }, ['property resourceId should not exist'])
    })

    it('leaves a cancelled court out of the order totals; the order stays open while its sibling is active', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      await confirm('test-customer', heldOrder.orderId, confirmBody(heldOrder.price.fingerprint)).expect(200)
      await request(server())
        .post(url(`/${MY_BOOKINGS_PATH}/${heldOrder.id}/${CANCEL_PATH}`))
        .set(as('test-customer'))
        .send({ expectedFeeMinor: 0 })
        .expect(200)
      const page = await request(server())
        .get(url(myOrderOf(heldOrder.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect({
        statuses: (page.body.bookings as { status: string }[]).map((b) => b.status),
        totalMinor: page.body.totalMinor,
        payment: page.body.payment,
      }).toEqual({
        statuses: ['cancelled', 'confirmed_unpaid'],
        totalMinor: 32000,
        payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
      })
      expect((await order(heldOrder.orderId)).status).toBe('open')
    })

    it('confirms an order with add-ons per booking against the order fingerprint: both courts, one part, one e-mail', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      const [k2, k3] = heldOrder.bookings.map((b) => b.id)
      const addOns = [{ bookingId: k2, addOnId: RAKETA, quantity: 1 }]
      const priced = await request(server())
        .post(url(PRICE))
        .set(as('test-customer'))
        .send({
          activityId: ACT.squash,
          startsAt: jihAt(D, '19:00').toISOString(),
          minutes: 60,
          courts: [
            { resourceId: court(2), addOns: [{ addOnId: RAKETA, quantity: 1 }] },
            { resourceId: court(3), addOns: [] },
          ],
        })
        .expect(200)
      expect(priced.body.totalMinor).toBe(69000)
      // The fingerprint of the order without the add-on is a changed price now.
      const changed = await confirm(
        'test-customer',
        heldOrder.orderId,
        confirmBody(heldOrder.price.fingerprint, { addOns }),
      ).expect(409)
      expect(changed.body).toEqual(
        error(409, 'PRICE_CHANGED', 'The price has changed since it was shown.', [
          '69000',
          priced.body.fingerprint as string,
        ]),
      )
      const res = await confirm(
        'test-customer',
        heldOrder.orderId,
        confirmBody(priced.body.fingerprint as string, { addOns }),
      ).expect(200)
      expect(res.body).toMatchObject({
        orderId: heldOrder.orderId,
        totalMinor: 69000,
        payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 69000 },
        emailQueued: true,
      })
      expect(
        (res.body.bookings as { id: string; status: string; totalMinor: number }[]).map((b) => [
          b.id,
          b.status,
          b.totalMinor,
        ]),
      ).toEqual([
        [k2, 'confirmed_unpaid', 37000],
        [k3, 'confirmed_unpaid', 32000],
      ])
      expect(await order(heldOrder.orderId)).toMatchObject({
        status: 'open',
        lines: [
          { bookingId: k2, kind: 'court_time', amountMinor: 32000 },
          { bookingId: k2, kind: 'add_on', amountMinor: 5000 },
          { bookingId: k3, kind: 'court_time', amountMinor: 32000 },
        ],
        dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 69000, dueAt: new Date('2026-11-12T19:00:00.000Z') }],
      })
      expect(await outbox()).toEqual([
        {
          kind: 'booking_confirmed',
          dedupeKey: `booking_confirmed:${heldOrder.orderId}`,
          recipientProfileId: PEOPLE_IDS.jihCustomer,
          payload: { orderId: heldOrder.orderId },
        },
      ])
      // The confirmed page reads the same order.
      const page = await request(server())
        .get(url(myOrderOf(heldOrder.orderId)))
        .set(as('test-customer'))
        .expect(200)
      expect(page.body).toEqual(res.body)
    })

    it('posts the order charge at confirmation, per court, with no account of the customer on the row', async () => {
      const held = await hold('test-customer', squashOn([4, 5], '20:00')).expect(201)
      const orderId = held.body.orderId as string
      const before = await onJih((tx) => tx.ledgerEntry.count({ where: { account: { orderId } } }))
      expect(before).toBe(0) // A hold posts nothing: the charge is written only at confirmation.
      await request(app.getHttpServer())
        .post(centreUrl('jih', `/${BOOKINGS_PATH}/${ORDERS_PATH}/${orderId}/${CONFIRM_PATH}`))
        .set(getAuthHeader('test-customer'))
        .send({
          remainder: 'pay_later',
          addOns: [],
          expectedFingerprint: held.body.price.fingerprint,
          acceptTermsVersion: null,
        })
        .expect(200)
      const entries = await onJih((tx) =>
        tx.ledgerEntry.findMany({
          where: { account: { orderId } },
          select: {
            amountMinor: true,
            transaction: { select: { kind: true, actorKind: true, actorStaffId: true } },
          },
        }),
      )
      expect(entries).toHaveLength(2)
      expect(entries.reduce((sum, entry) => sum + Number(entry.amountMinor), 0)).toBe(held.body.price.totalMinor)
      expect(entries[0]?.transaction).toEqual({ kind: 'order_charge', actorKind: 'customer', actorStaffId: null })
    })

    it('answers 409 SLOT_UNAVAILABLE naming the court that a closure took since the hold, and confirms nothing', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      const closure = await onJih((tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId: court(3),
            startsAt: jihAt(D, '18:00'),
            endsAt: jihAt(D, '21:00'),
            reasonKind: 'repair',
            reason: 'Oprava podlahy',
          },
        }),
      )
      try {
        const res = await confirm('test-customer', heldOrder.orderId, confirmBody(heldOrder.price.fingerprint)).expect(
          409,
        )
        expect(res.body).toEqual(error(409, 'SLOT_UNAVAILABLE', 'This time cannot be booked online.', [court(3)]))
        expect((await order(heldOrder.orderId)).bookings.map((b) => b.status)).toEqual(['held', 'held'])
      } finally {
        await onJih((tx) => tx.resourceClosure.delete({ where: { id: closure.id } }))
      }
    })

    it('answers 404 for an add-on of a booking outside the order, and keeps every court held', async () => {
      const mine = await held('test-customer', squashOn([2, 3], '19:00'))
      const other = await held('test-customer', squash(4, '19:00'))
      const res = await confirm(
        'test-customer',
        mine.orderId,
        confirmBody(mine.price.fingerprint, { addOns: [{ bookingId: other.id, addOnId: RAKETA, quantity: 1 }] }),
      ).expect(404)
      expect(res.body).toEqual(error(404, 'NOT_FOUND', 'The booking was not found.'))
      const dup = await confirm(
        'test-customer',
        mine.orderId,
        confirmBody(mine.price.fingerprint, {
          addOns: [
            { bookingId: mine.id, addOnId: RAKETA, quantity: 1 },
            { bookingId: mine.id.toUpperCase(), addOnId: RAKETA, quantity: 2 },
          ],
        }),
      ).expect(400)
      expect(dup.body).toEqual(invalid(["All addOns's elements must be unique"]))
      expect((await order(mine.orderId)).bookings.map((b) => b.status)).toEqual(['held', 'held'])
    })

    it('loses a version race on one of N bookings with 409 and leaves every booking held', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      const k3 = heldOrder.bookings[1]?.id ?? ''
      const orders = app.get(OrdersService)
      const replaceDraft = orders.replaceDraft.bind(orders)
      jest.spyOn(orders, 'replaceDraft').mockImplementationOnce(async (tx, orderId, input) => {
        await tx.booking.update({ where: { id: k3 }, data: { version: { increment: 1 } } })
        return replaceDraft(tx, orderId, input)
      })
      const res = await confirm('test-customer', heldOrder.orderId, confirmBody(heldOrder.price.fingerprint)).expect(
        409,
      )
      expect(res.body).toEqual(NOT_HELD)
      const stored = await order(heldOrder.orderId)
      expect(stored.bookings.map((b) => b.status)).toEqual(['held', 'held'])
      expect(stored.lines).toHaveLength(2)
      expect(await outbox()).toEqual([])
    })

    it('reloads a held order (GET), and answers why once it is not held any more', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      const reload = (identity: TestUsername) =>
        request(server())
          .get(url(orderOf(heldOrder.orderId)))
          .set(as(identity))
      const res = await reload('test-customer').expect(200)
      expect(res.body).toMatchObject({
        orderId: heldOrder.orderId,
        status: 'held',
        bookings: heldOrder.bookings,
        holdExpiresAt: '2026-11-10T09:15:00.000Z',
        price: { totalMinor: 64000, fingerprint: heldOrder.price.fingerprint },
      })
      expect((await reload('test-customer-trusted').expect(404)).body).toEqual(ORDER_NOT_FOUND)
      freezeDate(new Date(Date.parse(NOW) + 15 * MINUTE).toISOString())
      expect((await reload('test-customer').expect(409)).body).toEqual(HOLD_EXPIRED)
      freezeDate(NOW)
      await release('test-customer', heldOrder.orderId).expect(204)
      expect((await reload('test-customer').expect(409)).body).toEqual(NOT_HELD)
    })

    it('releases every court of the order with the order cancelled once; idempotent; own-only', async () => {
      const heldOrder = await held('test-customer', squashOn([2, 3], '19:00'))
      await release('test-customer-trusted', heldOrder.orderId).expect(404)
      await release('test-customer', heldOrder.orderId).expect(204)
      const stored = await order(heldOrder.orderId)
      expect(stored.status).toBe('cancelled')
      expect(stored.bookings.map((b) => b.status)).toEqual(['expired', 'expired'])
      await release('test-customer', heldOrder.orderId).expect(204)
      expect(await outbox()).toEqual([])
    })

    it(`answers 404 on ${MY_ORDERS_PATH}/:orderId for another customer, an unknown id and a guest-less 401`, async () => {
      const heldOrder = await held('test-customer', squash(2, '19:00'))
      await expectSignedIn(app, 'get', url(myOrderOf(heldOrder.orderId)))
      for (const [identity, id] of [
        ['test-customer-trusted', heldOrder.orderId],
        ['test-customer', UNKNOWN_ID],
      ] as const) {
        const res = await request(server())
          .get(url(myOrderOf(id)))
          .set(as(identity))
          .expect(404)
        expect(res.body).toEqual(ORDER_NOT_FOUND)
      }
      await request(server())
        .get(centreUrl('sever', myOrderOf(heldOrder.orderId)))
        .set(getAuthHeader('test-customer'))
        .expect(404)
      await expectSignedIn(app, 'get', url(orderOf(heldOrder.orderId)))
    })
  })
})
