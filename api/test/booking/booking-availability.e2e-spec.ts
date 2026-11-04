import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import { BookingOrigin, BookingStatus, WatchPart } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import {
  ACTIVITIES_PATH,
  BOOKING_PATH,
  BOOKINGS_PATH,
  DAY_PATH,
  DAYS_PATH,
  PRICE_PATH,
  RECEPTION_PATH,
  SLOTS_PATH,
} from '../../src/booking/config'
import { fromLocalDate, instantAt } from '../../src/catalogue/availability/local-time'
import { CustomLogger } from '../../src/logging/logger.service'
import { createBffDocument } from '../../src/openapi'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { postLedger } from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt } from '../utils/ledger.utils'
import { expectForeignCentre404, expectOptionalSignIn } from '../utils/security.utils'

const ACTIVITIES = `/${BOOKING_PATH}/${ACTIVITIES_PATH}`
const DAYS = `/${BOOKING_PATH}/${DAYS_PATH}`
const DAY = `/${BOOKING_PATH}/${DAY_PATH}`
const SLOTS = `/${BOOKING_PATH}/${SLOTS_PATH}`
const PRICE = `/${BOOKING_PATH}/${PRICE_PATH}`
const RAKETA = 'ca7a0000-0000-4000-8000-000000030001'

const JIH = CENTRE_IDS.jih
const TZ = 'Europe/Prague'
const ACT = CATALOGUE_IDS.activities
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`; Squash Kurt 1–6 are 1–6. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const SQUASH_COURTS = [1, 2, 3, 4, 5, 6].map(court)
const [KURT_1, KURT_2, , KURT_4, , KURT_6] = SQUASH_COURTS as [string, string, string, string, string, string]

/** Monday 2 November 2026, 9:00 in Prague (CET): today; the horizon (14 days) ends on 16 November. */
const NOW = '2026-11-02T08:00:00.000Z'
const MON = '2026-11-02'
const TUE = '2026-11-03'
const WED = '2026-11-04'
const THU = '2026-11-05'
/** Every Squash court is under a closure all day (M1). */
const CLOSED_MON = '2026-11-09'
const MINUTE_MS = 60_000

const H = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const at = (date: string, hhmm: string): Date => instantAt(date, H(hhmm), TZ)
const iso = (date: string, hhmm: string): string => at(date, hhmm).toISOString()

/**
 * Customer-booking design §4, §5.1 (T2): the picker's public reads on jih with a frozen clock. The scenario (written
 * once, as the owner): Tuesday's Squash evening is booked except Kurt 6 18:30–19:00 (a stale hold), Wednesday's Squash
 * is sold out (Kurt 4 under the seeded floor closure 15:00–18:00), test-customer watches Wednesday evening,
 * test-customer-debt owes a 150 Kč fee, test-customer-limited has two late-cancel strikes under a 2 / 90 / 1 000 Kč rule.
 */
describe('BookingAvailabilityController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let policyId: string
  let watchId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  /** A booking with its own order, as the owner (the hold flow is T3's). */
  async function book(
    tx: OwnerTx,
    resourceId: string,
    [date, from, to]: [string, string, string],
    {
      status = BookingStatus.confirmed_unpaid,
      holdExpiresAt = null,
      origin = BookingOrigin.native,
      profileId = PEOPLE_IDS.martinKratky,
      activityId = ACT.squash,
    }: {
      status?: BookingStatus
      holdExpiresAt?: Date | null
      origin?: BookingOrigin
      profileId?: string
      activityId?: string
    } = {},
  ) {
    const order = await tx.order.create({ data: { centreId: JIH, customerProfileId: profileId, currency: 'CZK' } })
    return tx.booking.create({
      data: {
        centreId: JIH,
        resourceId,
        activityId,
        orderId: order.id,
        bookerProfileId: profileId,
        cancellationPolicyId: policyId,
        status,
        source: 'desk',
        origin,
        startsAt: at(date, from),
        endsAt: at(date, to),
        holdExpiresAt,
        qrToken: randomBytes(32).toString('base64url'),
      },
      select: { id: true },
    })
  }

  beforeAll(async () => {
    freezeDate(NOW)
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    const now = new Date(NOW)
    await onJih(async (tx) => {
      // seedTestCentres wrote jih's default rules; the repeat late-canceller rule is turned on here (BKG-7).
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: { lateCancelLimitCount: 2, lateCancelPeriodDays: 90, lateCancelDepositMinor: 100_000 },
      })
      const policy = await tx.cancellationPolicy.findFirstOrThrow({
        where: { centreId: JIH, archivedAt: null },
        select: { id: true },
      })
      policyId = policy.id

      // Tuesday: Kurt 1–5 booked 15–22, Kurt 6 15–18:30 and 19–22; Kurt 1 7:00 held (live).
      for (const resourceId of SQUASH_COURTS.slice(0, 5)) await book(tx, resourceId, [TUE, '15:00', '22:00'])
      await book(tx, KURT_6, [TUE, '15:00', '18:30'])
      await book(tx, KURT_6, [TUE, '19:00', '22:00'])
      await book(tx, KURT_1, [TUE, '07:00', '07:30'], {
        status: BookingStatus.held,
        holdExpiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
        profileId: PEOPLE_IDS.jihTrusted,
      })
      // Free for every reader: a stale hold, a cancelled booking, imported history.
      await book(tx, KURT_6, [TUE, '18:30', '19:00'], {
        status: BookingStatus.held,
        holdExpiresAt: new Date(now.getTime() - MINUTE_MS),
        profileId: PEOPLE_IDS.jihTrusted,
      })
      await book(tx, KURT_6, [TUE, '07:00', '07:30'], { status: BookingStatus.cancelled })
      await book(tx, KURT_6, [TUE, '08:00', '09:00'], {
        status: BookingStatus.completed,
        origin: BookingOrigin.imported_history,
      })

      // Wednesday: sold out; Kurt 4 around its seeded closure (next Wednesday 15:00–18:00).
      for (const resourceId of SQUASH_COURTS.filter((id) => id !== KURT_4))
        await book(tx, resourceId, [WED, '07:00', '22:00'])
      await book(tx, KURT_4, [WED, '07:00', '15:00'])
      await book(tx, KURT_4, [WED, '18:00', '22:00'])

      const watch = await tx.bookingWatch.create({
        data: {
          centreId: JIH,
          customerProfileId: PEOPLE_IDS.jihCustomer,
          activityId: ACT.squash,
          date: fromLocalDate(WED),
          part: WatchPart.evening,
        },
      })
      watchId = watch.id

      for (const resourceId of SQUASH_COURTS)
        await tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId,
            startsAt: at(CLOSED_MON, '00:00'),
            endsAt: at(CLOSED_MON, '24:00'),
            reasonKind: 'tournament',
            reason: 'Turnaj',
          },
        })

      // BKG-13: a 150 Kč fee due yesterday.
      const debtOrder = await tx.order.create({
        data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihDebt, currency: 'CZK' },
      })
      await postFixtureDebt(
        tx,
        await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: debtOrder.id,
            seq: 1,
            purpose: 'fee',
            amountMinor: 15_000,
            dueAt: new Date(now.getTime() - 86_400_000),
          },
        }),
      )
      // BKG-7: two late cancellations 20 and 40 days ago.
      for (const daysAgo of [20, 40]) {
        const cancelled = await book(tx, KURT_2, ['2026-09-01', '10:00', '11:00'], {
          status: BookingStatus.cancelled,
          profileId: PEOPLE_IDS.jihLimited,
        })
        await tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId: cancelled.id,
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            actorKind: 'customer',
            limitStrike: true,
            createdAt: new Date(now.getTime() - daysAgo * 86_400_000),
          },
        })
      }
    })
  })

  afterAll(async () => {
    jest.useRealTimers()
    await app.close()
  })

  const get = (path: string, query: Record<string, string | number>, identity?: TestUsername, slug = 'jih') => {
    const req = request(app.getHttpServer()).get(centreUrl(slug, path)).query(query)
    return identity === undefined ? req : req.set(getAuthHeader(identity))
  }

  describe('security (ADR draft C: optional sign-in)', () => {
    it.each([
      [ACTIVITIES, ''],
      [DAYS, `?activityId=${ACT.squash}&from=${MON}&to=${TUE}`],
      [DAY, `?activityId=${ACT.squash}&date=${TUE}`],
      [SLOTS, `?activityId=${ACT.squash}&date=${TUE}&minutes=30`],
    ])('%s: a guest is served; a garbage, expired or empty token is a 401', async (path, query) => {
      await expectOptionalSignIn(app, 'get', centreUrl('jih', `${path}${query}`))
    })

    it.each([
      [DAYS, `?activityId=${ACT.severTennis}&from=${MON}&to=${TUE}`],
      [DAY, `?activityId=${ACT.severTennis}&date=${TUE}`],
      [SLOTS, `?activityId=${ACT.severTennis}&date=${TUE}&minutes=60`],
    ])("%s: sever's activity on jih is a 404 (XC-3)", async (path, query) => {
      await expectForeignCentre404(app, 'get', centreUrl('jih', `${path}${query}`))
    })

    it('an unknown activity is the plain 404', async () => {
      const res = await get(DAY, { activityId: UNKNOWN_ID, date: TUE }).expect(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe(`[GET] ${ACTIVITIES}`, () => {
    it("lists the live activities by sort order with today's free count (shortest offered length)", async () => {
      const res = await get(ACTIVITIES, {}).expect(200)
      const body = res.body as { name: string; today: object }[]
      expect(body[0]).toEqual({
        id: ACT.squash,
        name: 'Squash',
        sportPreset: 'squash',
        slotMinutes: 30,
        offeredMinutes: [30, 60, 90, 120],
        defaultMinutes: 60,
        defaultPickMode: 'calendar',
        calendarModeEnabled: true,
        timeSlotsModeEnabled: true,
        horizonDays: 14,
        resourceCount: 6,
        surfaces: ['wood'],
        // 9:00 (now) … 21:30.
        today: { state: 'free', freeCount: 26 },
      })
      expect(body.map((a) => [a.name, a.today])).toEqual([
        ['Squash', { state: 'free', freeCount: 26 }],
        ['Badminton', { state: 'free', freeCount: 25 }],
        ['Padel', { state: 'free', freeCount: 25 }],
        ['Tenis', { state: 'free', freeCount: 13 }],
        // Outdoor sand courts, season May–September.
        ['Beach volejbal', { state: 'closed', freeCount: 0 }],
        ['Nohejbal', { state: 'free', freeCount: 13 }],
      ])
      expect(body[3]).toMatchObject({ name: 'Tenis', resourceCount: 5, surfaces: ['clay', 'carpet', 'concrete'] })
      expect(body[1]).toMatchObject({ name: 'Badminton', defaultMinutes: 60, surfaces: [] })
    })

    it('counts the courts in season today; an activity wholly out of season keeps its full count', async () => {
      // Its own summer court for Tenis (season May–September, today is in November), removed again afterwards.
      const summer = 'ca7a0000-0000-4000-8000-0000000299a1'
      await onJih(async (tx) => {
        await tx.resource.create({
          data: {
            id: summer,
            centreId: JIH,
            name: 'Letní kurt',
            sortOrder: 99,
            surface: 'clay',
            indoor: false,
            floodlights: false,
            seasonStartMmdd: 501,
            seasonEndMmdd: 930,
          },
        })
        await tx.resourceActivity.create({ data: { centreId: JIH, resourceId: summer, activityId: ACT.tenis } })
      })
      try {
        const res = await get(ACTIVITIES, {}).expect(200)
        const body = res.body as { id: string; resourceCount: number }[]
        expect(body.find((a) => a.id === ACT.tenis)).toMatchObject({ resourceCount: 5 })
        // Both sand courts are out of season: the tile still says how many there are.
        expect(body.find((a) => a.id === ACT.beach)).toMatchObject({ resourceCount: 2 })
      } finally {
        await onJih(async (tx) => {
          await tx.resourceActivity.deleteMany({ where: { resourceId: summer } })
          await tx.resource.delete({ where: { id: summer } })
        })
      }
    })
  })

  describe(`[GET] ${DAYS}`, () => {
    it('answers past, free, sold out and beyond the horizon per date', async () => {
      const res = await get(DAYS, { activityId: ACT.squash, from: '2026-11-01', to: '2026-11-17' }).expect(200)
      const days = (res.body as { days: { date: string }[] }).days
      expect({ ...res.body, days: days.slice(0, 8) }).toEqual({
        activityId: ACT.squash,
        minutes: 30,
        days: [
          { date: '2026-11-01', state: 'past', freeCount: 0 },
          { date: MON, state: 'free', freeCount: 26 },
          // 7:00–14:30 on six courts, plus Kurt 6 18:30 (the stale hold).
          { date: TUE, state: 'free', freeCount: 17 },
          { date: WED, state: 'sold_out', freeCount: 0 },
          { date: THU, state: 'free', freeCount: 30 },
          { date: '2026-11-06', state: 'free', freeCount: 30 },
          { date: '2026-11-07', state: 'free', freeCount: 28 },
          { date: '2026-11-08', state: 'free', freeCount: 28 },
        ],
      })
      expect(days.slice(-2)).toEqual([
        { date: '2026-11-16', state: 'free', freeCount: 30 },
        { date: '2026-11-17', state: 'beyond_horizon', freeCount: 0 },
      ])
    })

    it('400 INVALID_TIME_WINDOW beyond 31 days or backwards', async () => {
      const long = await get(DAYS, { activityId: ACT.squash, from: '2026-11-01', to: '2026-12-02' }).expect(400)
      expect(long.body).toEqual({
        statusCode: 400,
        code: 'INVALID_TIME_WINDOW',
        message: 'The window must span at most 31 days.',
      })
      const back = await get(DAYS, { activityId: ACT.squash, from: TUE, to: MON }).expect(400)
      expect(back.body).toMatchObject({ code: 'INVALID_TIME_WINDOW' })
    })

    it('400 with every message for a missing query and an unknown parameter', async () => {
      const res = await get(DAYS, { from: '2026-02-30', foo: 1 }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'property foo should not exist',
          'activityId must be a UUID',
          'from must be a calendar date YYYY-MM-DD.',
          'to must be a calendar date YYYY-MM-DD.',
        ]),
      )
    })
  })

  describe(`[GET] ${DAY}`, () => {
    interface DayBody {
      state: string
      span: object | null
      nowMinute: number | null
      resources: {
        id: string
        name: string
        runs: object[]
        freeSlots: { startMinute: number; priceMinor: number | null }[]
      }[]
      alternatives: object | null
      me: object | null
    }
    const day = async (query: Record<string, string>, identity?: TestUsername) =>
      (await get(DAY, { activityId: ACT.squash, ...query }, identity).expect(200)).body as DayBody
    const kurt = (body: DayBody, id: string) => body.resources.find((r) => r.id === id)

    it('draws Kurt 6 as booked / free 18:30–19:00 / booked, priced for a guest by Všichni', async () => {
      const body = await day({ date: TUE })
      expect({
        state: body.state,
        span: body.span,
        nowMinute: body.nowMinute,
        alternatives: body.alternatives,
        me: body.me,
      }).toEqual({
        state: 'free',
        span: { startMinute: H('07:00'), endMinute: H('22:00') },
        nowMinute: null,
        alternatives: null,
        me: null,
      })
      expect(kurt(body, KURT_6)).toEqual({
        id: KURT_6,
        name: 'Kurt 6',
        surface: 'wood',
        surfaceName: null,
        indoor: true,
        floodlights: false,
        // The cancelled 7:00 and the imported-history 8:00 rows are free; so is the stale 18:30 hold.
        runs: [
          { kind: 'free', startMinute: H('07:00'), endMinute: H('15:00') },
          { kind: 'booked', startMinute: H('15:00'), endMinute: H('18:30') },
          { kind: 'free', startMinute: H('18:30'), endMinute: H('19:00') },
          { kind: 'booked', startMinute: H('19:00'), endMinute: H('22:00') },
        ],
        freeSlots: [
          ...Array.from({ length: 16 }, (_, i) => ({
            startMinute: H('07:00') + i * 30,
            startsAt: new Date(at(TUE, '07:00').getTime() + i * 30 * MINUTE_MS).toISOString(),
            priceMinor: 15_000,
          })),
          { startMinute: H('18:30'), startsAt: iso(TUE, '18:30'), priceMinor: 20_000 },
        ],
      })
      // A live hold blocks its time.
      expect(kurt(body, KURT_1)?.runs.slice(0, 2)).toEqual([
        { kind: 'booked', startMinute: H('07:00'), endMinute: H('07:30') },
        { kind: 'free', startMinute: H('07:30'), endMinute: H('15:00') },
      ])
    })

    it("prices for test-customer's groups (Studenti 220 before 15:00, Členové 320 after) and shows the caller", async () => {
      const body = await day({ date: TUE }, 'test-customer')
      const prices = kurt(body, KURT_6)?.freeSlots.map((s) => [s.startMinute, s.priceMinor])
      expect(prices?.[0]).toEqual([H('07:00'), 11_000])
      expect(prices?.at(-1)).toEqual([H('18:30'), 16_000])
      expect(body.me).toEqual({ watch: null, blocked: null })
    })

    it('prices staff without a customer profile here as a guest, with no caller part', async () => {
      const body = await day({ date: TUE }, 'test-reception')
      expect(kurt(body, KURT_6)?.freeSlots.at(-1)?.priceMinor).toBe(20_000)
      expect(body.me).toBeNull()
    })

    it('marks today: nowMinute, past slots before now', async () => {
      const body = await day({ date: MON })
      expect(body.nowMinute).toBe(H('09:00'))
      expect(kurt(body, KURT_1)?.runs).toEqual([
        { kind: 'past', startMinute: H('07:00'), endMinute: H('09:00') },
        { kind: 'free', startMinute: H('09:00'), endMinute: H('22:00') },
      ])
    })

    it('offers the alternatives on a sold-out day: 3 nearest priced, other activities with space', async () => {
      const body = await day({ date: WED })
      expect(body.state).toBe('sold_out')
      expect(kurt(body, KURT_4)?.runs).toEqual([
        { kind: 'booked', startMinute: H('07:00'), endMinute: H('15:00') },
        { kind: 'closed', startMinute: H('15:00'), endMinute: H('18:00') },
        { kind: 'booked', startMinute: H('18:00'), endMinute: H('22:00') },
      ])
      expect(body.alternatives).toEqual({
        nearest: [
          // Tuesday first (distance 1, earlier); Kurt 1 is held at 7:00, so Kurt 2 is assigned.
          {
            date: TUE,
            startMinute: H('07:00'),
            startsAt: iso(TUE, '07:00'),
            minutes: 60,
            resourceId: KURT_2,
            resourceName: 'Kurt 2',
            priceMinor: 30_000,
          },
          {
            date: TUE,
            startMinute: H('07:30'),
            startsAt: iso(TUE, '07:30'),
            minutes: 60,
            resourceId: KURT_1,
            resourceName: 'Kurt 1',
            priceMinor: 30_000,
          },
          {
            date: THU,
            startMinute: H('07:00'),
            startsAt: iso(THU, '07:00'),
            minutes: 60,
            resourceId: KURT_1,
            resourceName: 'Kurt 1',
            priceMinor: 30_000,
          },
        ],
        otherActivities: [
          { activityId: ACT.badminton, name: 'Badminton', freeCount: 29, firstStartMinutes: [420, 450, 480, 510] },
          { activityId: ACT.padel, name: 'Padel', freeCount: 29, firstStartMinutes: [420, 450, 480, 510] },
          { activityId: ACT.tenis, name: 'Tenis', freeCount: 15, firstStartMinutes: [420, 480, 540, 600] },
          { activityId: ACT.nohejbal, name: 'Nohejbal', freeCount: 15, firstStartMinutes: [420, 480, 540, 600] },
        ],
      })
    })

    it("prices the nearest times for the caller's groups", async () => {
      const body = (await day({ date: WED }, 'test-customer')) as DayBody & {
        alternatives: { nearest: { priceMinor: number }[] }
      }
      expect(body.alternatives.nearest.map((n) => n.priceMinor)).toEqual([22_000, 22_000, 22_000])
    })

    it("shows test-customer's watch on the date", async () => {
      expect((await day({ date: WED }, 'test-customer')).me).toEqual({
        watch: { id: watchId, activityId: ACT.squash, date: WED, part: 'evening', notifiedAt: null },
        blocked: null,
      })
      expect((await day({ date: TUE }, 'test-customer')).me).toEqual({ watch: null, blocked: null })
    })

    it('shows the debt block (BKG-13) and the repeat late-canceller block (BKG-7)', async () => {
      expect((await day({ date: TUE }, 'test-customer-debt')).me).toEqual({
        watch: null,
        blocked: {
          reason: 'debt',
          owedMinor: 15_000,
          strikes: null,
          depositMinor: null,
          topUpMode: null,
          requiredMinor: null,
          missingMinor: null,
        },
      })
      expect((await day({ date: TUE }, 'test-customer-limited')).me).toEqual({
        watch: null,
        blocked: {
          reason: 'limit',
          owedMinor: null,
          strikes: 2,
          depositMinor: 100_000,
          topUpMode: null,
          requiredMinor: null,
          missingMinor: null,
        },
      })
      expect((await day({ date: TUE }, 'test-customer-watch')).me).toEqual({ watch: null, blocked: null })
    })

    it('lifts the BKG-7 block while the available credit holds the deposit, and a live payment lowers it (credit design §2.5)', async () => {
      const PROFILE = PEOPLE_IDS.jihLimited
      const opening = (amountMinor: number) =>
        onJih((tx) =>
          postLedger(tx, {
            kind: 'opening_balance',
            actor: { kind: 'import', staffId: null },
            occurredAt: new Date(NOW),
            entries: [
              { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
              { account: { kind: 'customer_credit', profileId: PROFILE }, amountMinor: 0 - amountMinor },
            ],
          }),
        )
      const me = async () => (await day({ date: TUE }, 'test-customer-limited')).me
      const limited = {
        watch: null,
        blocked: {
          reason: 'limit',
          owedMinor: null,
          strikes: 2,
          depositMinor: 100_000,
          topUpMode: null,
          requiredMinor: null,
          missingMinor: null,
        },
      }
      await opening(100_000)
      expect(await me()).toEqual({ watch: null, blocked: null })
      const account = await onJih((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'availability-merchant',
            secretCiphertext: Buffer.from('not-a-secret'),
            keyRef: 'availability-key',
          },
        }),
      )
      const payment = await onJih((tx) =>
        tx.payment.create({
          data: {
            centreId: JIH,
            customerProfileId: PROFILE,
            gatewayAccountId: account.id,
            provider: 'comgate',
            tender: 'gateway',
            status: 'pending',
            amountMinor: 100,
            currency: 'CZK',
            creditReservedMinor: 1,
            createdAt: new Date(NOW),
          },
        }),
      )
      try {
        expect(await me()).toEqual(limited)
      } finally {
        await onJih(async (tx) => {
          await tx.payment.delete({ where: { id: payment.id } })
          await tx.paymentGatewayAccount.delete({ where: { id: account.id } })
        })
        await opening(-100_000)
      }
      expect(await me()).toEqual(limited)
    })

    it('shows the staff block (CUS-7) before any other, without its reason', async () => {
      const block = (blockedAt: Date | null) =>
        inCentre(db, JIH, async (tx) =>
          tx.customerProfile.updateMany({
            where: { id: { in: [PEOPLE_IDS.jihBlocked, PEOPLE_IDS.jihDebt] } },
            data: {
              blockedAt,
              blockReason: blockedAt === null ? null : 'Opakované neplacení',
              blockedByStaffId: blockedAt === null ? null : (await tx.staffMember.findFirstOrThrow()).id,
            },
          }),
        )
      await block(new Date(NOW))
      try {
        const staffBlock = {
          watch: null,
          blocked: {
            reason: 'staff_block',
            owedMinor: null,
            strikes: null,
            depositMinor: null,
            topUpMode: null,
            requiredMinor: null,
            missingMinor: null,
          },
        }
        expect((await day({ date: TUE }, 'test-customer-blocked')).me).toEqual(staffBlock)
        // Blocked and in debt: the staff block is checked first.
        expect((await day({ date: TUE }, 'test-customer-debt')).me).toEqual(staffBlock)
      } finally {
        await block(null)
      }
      expect((await day({ date: TUE }, 'test-customer-blocked')).me).toEqual({ watch: null, blocked: null })
    })

    it('keeps only the courts of a surface (RES-8); an unpriced time is null', async () => {
      const body = await day({ activityId: ACT.tenis, date: TUE, surface: 'clay' })
      expect(body.resources.map((r) => r.name)).toEqual(['Kurt 1', 'Kurt 2'])
      // Tenis outdoor courts have no list on 3 November (pricing seed): no price, never 0.
      expect(body.resources[0]?.freeSlots[0]).toEqual({
        startMinute: H('07:00'),
        startsAt: iso(TUE, '07:00'),
        priceMinor: null,
      })
    })

    it('400 for a bad surface, a bad date and an unknown parameter', async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: '2026-13-01', surface: 'ice', foo: 1 }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'property foo should not exist',
          'date must be a calendar date YYYY-MM-DD.',
          'surface must be one of the following values: clay, carpet, concrete, hard, artificial_grass, wood, sand, other',
        ]),
      )
    })
  })

  describe(`[GET] ${SLOTS}`, () => {
    interface SlotsBody {
      state: string
      columns: number
      rows: { chips: { startMinute: number; state: string; resourceIds: string[] }[] }[]
      resources: object[]
      alternatives: object | null
      me: object | null
    }
    const slots = async (query: Record<string, string | number>, identity?: TestUsername) =>
      (await get(SLOTS, { activityId: ACT.squash, ...query }, identity).expect(200)).body as SlotsBody
    const compact = (body: SlotsBody) =>
      body.rows.map((row) =>
        row.chips.map((c) => `${String(c.startMinute)}:${c.state}:${String(c.resourceIds.length)}`),
      )

    it("answers the caller's court limit for the date (design §18.2): the centre's for a guest, more by a group", async () => {
      await onJih((tx) =>
        tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { maxCourtsAtOnce: 6 } }),
      )
      try {
        const limit = async (path: string, identity?: TestUsername) =>
          (
            (
              await get(
                path,
                { activityId: ACT.squash, date: THU, ...(path === SLOTS ? { minutes: 60 } : {}) },
                identity,
              ).expect(200)
            ).body as {
              courtLimit: number
            }
          ).courtLimit
        expect([await limit(SLOTS), await limit(DAY)]).toEqual([4, 4])
        expect([await limit(SLOTS, 'test-customer'), await limit(DAY, 'test-customer')]).toEqual([6, 6])
        expect(await limit(SLOTS, 'test-customer-trusted')).toBe(4)
      } finally {
        await onJih((tx) =>
          tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { maxCourtsAtOnce: null } }),
        )
      }
    })

    it('30 minutes on Tuesday: one free chip at 18:30 on Kurt 6 in the evening', async () => {
      const body = await slots({ date: TUE, minutes: 30 })
      expect({ state: body.state, columns: body.columns, alternatives: body.alternatives, me: body.me }).toEqual({
        state: 'free',
        columns: 4,
        alternatives: null,
        me: null,
      })
      const rows = compact(body)
      expect(rows[0]).toEqual(['360:none:0', '390:none:0', '420:free:5', '450:free:6'])
      expect(rows.slice(-2)).toEqual([
        ['1080:taken:0', '1110:free:1', '1140:taken:0', '1170:taken:0'],
        ['1200:taken:0', '1230:taken:0', '1260:taken:0', '1290:taken:0'],
      ])
      expect(body.rows.at(-2)?.chips[1]).toEqual({
        startMinute: H('18:30'),
        endMinute: H('19:00'),
        state: 'free',
        startsAt: iso(TUE, '18:30'),
        resourceIds: [KURT_6],
      })
      expect(body.resources[0]).toEqual({
        id: KURT_1,
        name: 'Kurt 1',
        surface: 'wood',
        surfaceName: null,
        indoor: true,
      })
    })

    it('60 minutes on Tuesday: no free chip from 15:00 to 22:00', async () => {
      const rows = compact(await slots({ date: TUE, minutes: 60 }))
      expect(rows.slice(-2)).toEqual([
        ['1080:taken:0', '1110:taken:0', '1140:taken:0', '1170:taken:0'],
        ['1200:taken:0', '1230:taken:0', '1260:taken:0', '1290:none:0'],
      ])
    })

    it('starts today at the row containing now', async () => {
      expect(compact(await slots({ date: MON, minutes: 30 }))[0]).toEqual([
        '480:none:0',
        '510:none:0',
        '540:free:6',
        '570:free:6',
      ])
    })

    it('a sold-out day carries the alternatives and the caller', async () => {
      const body = await slots({ date: WED, minutes: 30 }, 'test-customer')
      expect(body.state).toBe('sold_out')
      expect(body.alternatives).toMatchObject({ nearest: [{ date: TUE }, { date: TUE }, { date: THU }] })
      expect(body.me).toMatchObject({ watch: { id: watchId }, blocked: null })
    })

    it('400 INVALID_BOOKING_LENGTHS for a length the activity does not offer', async () => {
      const res = await get(SLOTS, { activityId: ACT.squash, date: TUE, minutes: 45 }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'INVALID_BOOKING_LENGTHS',
        message: "The length must be one of the activity's offered lengths (30, 60, 90, 120 minutes).",
      })
    })

    it('400 without minutes', async () => {
      const res = await get(SLOTS, { activityId: ACT.squash, date: TUE }).expect(400)
      expect(res.body).toEqual(invalid(['minutes must be an integer number']))
    })
  })
  describe('OpenAPI contract', () => {
    it("publishes a chip's resourceIds as an array of uuids, not an array of arrays", () => {
      const schemas = createBffDocument(app).components?.schemas as Record<string, { properties: object }>
      expect(schemas.SlotChipDto?.properties).toMatchObject({
        resourceIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
      })
    })
  })

  describe('closed days (M1, M2, L6)', () => {
    it('closes a day whose every court is under a closure: no free time, no alternatives', async () => {
      const day = await get(DAY, { activityId: ACT.squash, date: CLOSED_MON }, 'test-customer').expect(200)
      expect({
        state: day.body.state,
        span: day.body.span,
        alternatives: day.body.alternatives,
        me: day.body.me,
      }).toEqual({
        state: 'closed',
        // The span still draws the open hours; every run is closed.
        span: { startMinute: H('07:00'), endMinute: H('22:00') },
        alternatives: null,
        me: { watch: null, blocked: null },
      })
      expect((day.body as { resources: { runs: object[] }[] }).resources[0]?.runs).toEqual([
        { kind: 'closed', startMinute: H('07:00'), endMinute: H('22:00') },
      ])
      const slots = await get(SLOTS, { activityId: ACT.squash, date: CLOSED_MON, minutes: 30 }).expect(200)
      expect({ state: slots.body.state, rows: slots.body.rows, alternatives: slots.body.alternatives }).toEqual({
        state: 'closed',
        rows: [],
        alternatives: null,
      })
      const days = await get(DAYS, { activityId: ACT.squash, from: CLOSED_MON, to: CLOSED_MON }).expect(200)
      expect(days.body.days).toEqual([{ date: CLOSED_MON, state: 'closed', freeCount: 0 }])
    })

    it('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived activity on every read', async () => {
      await onJih((tx) => tx.activity.update({ where: { id: ACT.padel }, data: { archivedAt: new Date(NOW) } }))
      try {
        for (const [path, query] of [
          [DAY, { activityId: ACT.padel, date: TUE }],
          [SLOTS, { activityId: ACT.padel, date: TUE, minutes: 60 }],
          [DAYS, { activityId: ACT.padel, from: MON, to: TUE }],
        ] as const) {
          const res = await get(path, query).expect(409)
          expect(res.body).toEqual({
            statusCode: 409,
            code: 'CATALOGUE_ITEM_ARCHIVED',
            message: 'The activity is archived.',
          })
        }
      } finally {
        await onJih((tx) => tx.activity.update({ where: { id: ACT.padel }, data: { archivedAt: null } }))
      }
    })

    describe('today after closing time (22:10)', () => {
      beforeAll(() => {
        freezeDate('2026-11-02T21:10:00.000Z')
      })
      afterAll(() => {
        freezeDate(NOW)
      })

      it('is closed, not sold out: no alternatives', async () => {
        const day = await get(DAY, { activityId: ACT.squash, date: MON }).expect(200)
        expect({ state: day.body.state, nowMinute: day.body.nowMinute, alternatives: day.body.alternatives }).toEqual({
          state: 'closed',
          nowMinute: H('22:10'),
          alternatives: null,
        })
        const activities = await get(ACTIVITIES, {}).expect(200)
        expect((activities.body as { today: object }[])[0]?.today).toEqual({ state: 'closed', freeCount: 0 })
        const days = await get(DAYS, { activityId: ACT.squash, from: MON, to: TUE }).expect(200)
        expect(days.body.days).toEqual([
          { date: MON, state: 'closed', freeCount: 0 },
          { date: TUE, state: 'free', freeCount: 17 },
        ])
      })
    })
  })

  /**
   * PRC-7 parity: a one-slot price on the timeline equals what `POST /booking/price` charges for that slot and caller,
   * on a weekday, on the public holiday 17. 11. (8:00–20:00, its own price row), inside a surcharge window and at the
   * last start of the day. The clock moves to Monday 16. 11. 8:00 so the holiday lies inside the horizon.
   */
  describe('PRC-7: the price shown is the price charged', () => {
    const MON_16 = '2026-11-16'
    const HOLIDAY = '2026-11-17'
    let surchargeId: number

    beforeAll(async () => {
      freezeDate('2026-11-16T07:00:00.000Z')
      surchargeId = await onJih(async (tx) => {
        const row = await tx.surcharge.create({
          data: {
            centreId: JIH,
            priceListId: PRICING_IDS.priceLists.squash,
            name: 'Večerní příplatek',
            amountMinor: 2000,
            unit: 'per_hour',
            weekdays: [1, 2, 3, 4, 5],
            fromMinute: H('20:00'),
            toMinute: H('22:00'),
          },
          select: { id: true },
        })
        return row.id
      })
    })

    afterAll(async () => {
      await onJih((tx) => tx.surcharge.delete({ where: { id: surchargeId } }))
      freezeDate(NOW)
    })

    const parity = async (date: string, hhmm: string, identity?: TestUsername) => {
      const day = await get(DAY, { activityId: ACT.squash, date }, identity).expect(200)
      const body = day.body as {
        resources: { id: string; freeSlots: { startMinute: number; startsAt: string; priceMinor: number }[] }[]
      }
      const slot = body.resources.find((r) => r.id === KURT_1)?.freeSlots.find((s) => s.startMinute === H(hhmm))
      const req = request(app.getHttpServer())
        .post(centreUrl('jih', PRICE))
        .send({ activityId: ACT.squash, resourceId: KURT_1, startsAt: slot?.startsAt, minutes: 30, addOns: [] })
      const price = await (identity === undefined ? req : req.set(getAuthHeader(identity))).expect(200)
      return { shown: slot?.priceMinor, charged: price.body.totalMinor as number }
    }

    it.each([
      ['a guest on a weekday morning', MON_16, '09:00', undefined, 15_000],
      ['a group member (Studenti) on a weekday morning', MON_16, '09:00', 'test-customer', 11_000],
      ['a guest on the public holiday', HOLIDAY, '10:00', undefined, 20_000],
      ['a group member (Členové) on the public holiday', HOLIDAY, '10:00', 'test-customer', 16_000],
      ['a guest inside the surcharge window', MON_16, '20:30', undefined, 21_000],
      ['a group member at the last start of the day', MON_16, '21:30', 'test-customer', 17_000],
    ] as const)('%s', async (_case, date, hhmm, identity, expected) => {
      expect(await parity(date, hhmm, identity)).toEqual({ shown: expected, charged: expected })
    })

    it('reads the holiday hours (8:00–20:00) on the public holiday', async () => {
      const day = await get(DAY, { activityId: ACT.squash, date: HOLIDAY }).expect(200)
      expect({ state: day.body.state, span: day.body.span }).toEqual({
        state: 'free',
        span: { startMinute: H('08:00'), endMinute: H('20:00') },
      })
    })
  })

  describe(`[POST] ${PRICE}`, () => {
    const squash = (overrides: object = {}) => ({
      activityId: ACT.squash,
      resourceId: KURT_1,
      startsAt: iso(THU, '19:00'),
      minutes: 60,
      addOns: [],
      ...overrides,
    })
    const price = (body: object, identity?: TestUsername) => {
      const req = request(app.getHttpServer()).post(centreUrl('jih', PRICE)).send(body)
      return identity === undefined ? req : req.set(getAuthHeader(identity))
    }
    const setPayLater = (data: { activity?: boolean; clenove?: boolean; trusted?: boolean }) =>
      onJih(async (tx) => {
        await tx.activity.update({ where: { id: ACT.squash }, data: { payLaterAllowed: data.activity ?? false } })
        await tx.customerGroup.update({
          where: { id: PRICING_IDS.groups.clenove },
          data: { payLaterAllowed: data.clenove ?? false },
        })
        await tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihTrusted },
          data: { trustedPayLater: data.trusted ?? false },
        })
      })

    afterEach(async () => {
      await setPayLater({})
    })

    it('a guest is served; a garbage, expired or empty token is a 401', async () => {
      await expectOptionalSignIn(app, 'post', centreUrl('jih', PRICE))
    })

    describe('a time without a price: Tenis Kurt 1 Út 3. 11. 10:00 has no list in the pricing seed', () => {
      const TENIS_KURT_1 = 'ca7a0000-0000-4000-8000-000000020013'
      const unpriced = {
        activityId: ACT.tenis,
        startsAt: iso(TUE, '10:00'),
        minutes: 60,
      }
      const single = { ...unpriced, resourceId: TENIS_KURT_1, addOns: [] }
      const refusal = {
        statusCode: 409,
        code: 'PRICE_UNAVAILABLE',
        message: 'This time has no price.',
        details: ['no_price_list', TUE, '600'],
      }
      const warnings = () => jest.spyOn(app.get(CustomLogger), 'warn')

      it.each([
        ['a guest', undefined],
        ['a customer', 'test-customer'],
      ] as const)('the preview answers %s 200 with its reason and logs no warning', async (_who, identity) => {
        const warn = warnings()
        try {
          const res = await price(single, identity).expect(200)
          expect(res.body).toEqual({ priced: false, reason: 'no_price_list', date: TUE, minute: 600 })
          expect(warn).not.toHaveBeenCalled()
        } finally {
          warn.mockRestore()
        }
      })

      it('names the time of a selection where only a later court has none, in the courts form', async () => {
        const courts = [
          { resourceId: 'ca7a0000-0000-4000-8000-000000020015', addOns: [] },
          { resourceId: TENIS_KURT_1, addOns: [] },
        ]
        const res = await price({ ...unpriced, courts }).expect(200)
        expect(res.body).toMatchObject({ priced: false, reason: 'no_price_list', date: TUE })
      })

      it('a priced answer says so', async () => {
        expect((await price(squash()).expect(200)).body.priced).toBe(true)
      })

      it('a hold of that time still answers 409 PRICE_UNAVAILABLE, and logs it', async () => {
        const warn = warnings()
        // Otherwise the prepayment gate answers before the price is asked.
        await onJih((tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { payLaterAllowed: true } }))
        try {
          const res = await request(app.getHttpServer())
            .post(centreUrl('jih', `/${BOOKINGS_PATH}`))
            .set(getAuthHeader('test-customer'))
            .send({ ...unpriced, resourceIds: [TENIS_KURT_1] })
          expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: refusal })
          expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'RESPONSE_ERROR' }))
        } finally {
          warn.mockRestore()
          await onJih((tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { payLaterAllowed: false } }))
        }
      })

      it('a desk create on that time still answers 409 PRICE_UNAVAILABLE', async () => {
        const res = await request(app.getHttpServer())
          .post(centreUrl('jih', `/${RECEPTION_PATH}/${BOOKINGS_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({
            ...single,
            customerProfileId: PEOPLE_IDS.jihCustomer,
            payment: 'at_desk',
            expectedFingerprint: 'a'.repeat(64),
          })
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: refusal })
      })

      it('an archived activity is still a refusal, not an unpriced answer', async () => {
        await onJih((tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { archivedAt: new Date() } }))
        try {
          const res = await price(single).expect(409)
          expect(res.body.code).toBe('CATALOGUE_ITEM_ARCHIVED')
        } finally {
          await onJih((tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { archivedAt: null } }))
        }
      })
    })

    it('prices a guest by Všichni with every field and no checkout', async () => {
      const res = await price(squash({ addOns: [{ addOnId: RAKETA, quantity: 1 }] })).expect(200)
      const lines = [
        {
          kind: 'court_time',
          label: null,
          addOnId: null,
          resourceId: KURT_1,
          quantity: 60,
          unitPriceMinor: 40_000,
          amountMinor: 40_000,
          vatRateBp: 2100,
          startsAt: iso(THU, '19:00'),
          endsAt: iso(THU, '20:00'),
        },
        {
          kind: 'add_on',
          label: 'Zapůjčení rakety',
          addOnId: RAKETA,
          resourceId: KURT_1,
          quantity: 1,
          unitPriceMinor: 5000,
          amountMinor: 5000,
          vatRateBp: 2100,
          startsAt: null,
          endsAt: null,
        },
      ]
      expect(res.body).toEqual({
        priced: true,
        currency: 'CZK',
        totalMinor: 45_000,
        lines,
        vat: [{ rateBp: 2100, grossMinor: 45_000, vatMinor: 7810 }],
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        courts: [{ resourceId: KURT_1, totalMinor: 45_000, fingerprint: res.body.fingerprint as string, lines }],
        checkout: null,
        benefit: null,
        discount: null,
        pass: null,
        voucher: null,
        remainderMinor: 45_000,
      })
    })

    it('prices several courts (design §18.3): per court in display order, the order total, VAT and fingerprint', async () => {
      const single = await price(squash({ addOns: [{ addOnId: RAKETA, quantity: 1 }] }), 'test-customer').expect(200)
      const { resourceId: _resourceId, addOns: _addOns, ...base } = squash()
      // The courts form with one court is the single form, fingerprint included.
      const one = await price(
        { ...base, courts: [{ resourceId: KURT_1, addOns: [{ addOnId: RAKETA, quantity: 1 }] }] },
        'test-customer',
      ).expect(200)
      expect(one.body).toEqual(single.body)
      const two = await price(
        {
          ...base,
          courts: [
            { resourceId: KURT_2, addOns: [] },
            { resourceId: KURT_1, addOns: [{ addOnId: RAKETA, quantity: 1 }] },
          ],
        },
        'test-customer',
      ).expect(200)
      expect(two.body).toMatchObject({
        totalMinor: 69_000,
        vat: [{ rateBp: 2100, grossMinor: 69_000 }],
        courts: [
          { resourceId: KURT_1, totalMinor: 37_000, fingerprint: single.body.fingerprint },
          { resourceId: KURT_2, totalMinor: 32_000 },
        ],
      })
      expect((two.body.lines as { resourceId: string }[]).map((line) => line.resourceId)).toEqual([
        KURT_1,
        KURT_1,
        KURT_2,
      ])
      expect(two.body.fingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect(two.body.fingerprint).not.toBe(single.body.fingerprint)
      // Either form, not both, not neither; distinct courts, at most 8.
      const both = await price({ ...squash(), courts: [{ resourceId: KURT_2, addOns: [] }] }).expect(400)
      expect(both.body).toEqual(invalid(['courts must be sent without resourceId and addOns.']))
      const neither = await price(base).expect(400)
      expect(neither.body).toEqual(invalid(['resourceId must be a UUID']))
      const dup = await price({
        ...base,
        courts: [
          { resourceId: KURT_1, addOns: [] },
          { resourceId: KURT_1.toUpperCase(), addOns: [] },
        ],
      }).expect(400)
      expect(dup.body).toEqual(invalid(["All courts's elements must be unique"]))
    })

    it('prices test-customer as Členové; prepayment required while nothing allows pay later', async () => {
      const res = await price(squash(), 'test-customer').expect(200)
      expect({ total: res.body.totalMinor, checkout: res.body.checkout }).toEqual({
        total: 32_000,
        checkout: {
          remainderMethods: [],
          payLaterReason: null,
          benefitOffers: [],
          passOffers: [],
          voucherAccepted: false,
          credit: null,
        },
      })
    })

    it('names why pay later is allowed (BKG-5): activity, group, trusted', async () => {
      await setPayLater({ clenove: true, trusted: true })
      const group = await price(squash(), 'test-customer').expect(200)
      expect(group.body.checkout).toEqual({
        remainderMethods: ['pay_later'],
        payLaterReason: 'group',
        benefitOffers: [],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
      const trusted = await price(squash(), 'test-customer-trusted').expect(200)
      expect(trusted.body.checkout).toEqual({
        remainderMethods: ['pay_later'],
        payLaterReason: 'trusted',
        benefitOffers: [],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
      const watch = await price(squash(), 'test-customer-watch').expect(200)
      expect(watch.body.checkout).toEqual({
        remainderMethods: [],
        payLaterReason: null,
        benefitOffers: [],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
      await setPayLater({ activity: true })
      const everyone = await price(squash(), 'test-customer-watch').expect(200)
      expect(everyone.body.checkout).toEqual({
        remainderMethods: ['pay_later'],
        payLaterReason: 'activity',
        benefitOffers: [],
        passOffers: [],
        voucherAccepted: false,
        credit: null,
      })
    })

    it('rejects client amounts and unknown properties (whitelist, XC-8) and a length off the slot', async () => {
      const extras = await price({ ...squash(), totalMinor: 1, bookerProfileId: PEOPLE_IDS.jihCustomer }).expect(400)
      expect(extras.body).toEqual(
        invalid(['property totalMinor should not exist', 'property bookerProfileId should not exist']),
      )
      const length = await price(squash({ minutes: 45 })).expect(400)
      expect(length.body).toEqual({
        statusCode: 400,
        code: 'INVALID_BOOKING_LENGTHS',
        message: 'The length must be a multiple of the 30-minute slot.',
      })
      const naive = await price(squash({ startsAt: '2026-11-05T19:00:00' })).expect(400)
      expect(naive.body).toEqual(invalid(['startsAt must name its offset (Z or ±hh:mm).']))
    })

    it("answers 404 for sever's resource on jih (XC-3)", async () => {
      await expectForeignCentre404(
        app,
        'post',
        centreUrl('jih', PRICE),
        squash({ resourceId: CATALOGUE_IDS.resources.severCourt1 }),
      )
    })
  })
})
