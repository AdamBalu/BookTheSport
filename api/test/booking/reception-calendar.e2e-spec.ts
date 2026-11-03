import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import {
  BookingEventKind,
  BookingOrigin,
  BookingStatus,
  Currency,
  OpeningExceptionKind,
  OrderLineKind,
} from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  ACTIVITIES_PATH,
  DAY_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_PATH,
  STAMP_PATH,
  WEEK_PATH,
} from '../../src/booking/config'
import { fromLocalDate, instantAt } from '../../src/catalogue/availability/local-time'
import {
  ACTIVITIES_PATH as CATALOGUE_ACTIVITIES_PATH,
  ARCHIVE_PATH,
  CATALOGUE_TAG,
  RESOURCES_PATH,
} from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureLedger } from '../utils/ledger.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const BASE = `/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}`
const ACTIVITIES = `${BASE}/${ACTIVITIES_PATH}`
const DAY = `${BASE}/${DAY_PATH}`
const DAY_STAMP = `${BASE}/${DAY_PATH}/${STAMP_PATH}`
const WEEK = `${BASE}/${WEEK_PATH}`
const WEEK_STAMP = `${BASE}/${WEEK_PATH}/${STAMP_PATH}`

const JIH = CENTRE_IDS.jih
const TZ = 'Europe/Prague'
const ACT = CATALOGUE_IDS.activities
/** The seeded courts (prisma/seed/catalogue.seed.ts): Squash Kurt 1–6 are 1–6, Badminton 7–10, Tenis 13–16, Kurt 5 19. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const [K1, K2, K3, K4, K5, K6] = [1, 2, 3, 4, 5, 6].map(court) as [string, string, string, string, string, string]
const BADMINTON_1 = court(7)
const TENIS_1 = court(13)
const HRISTE = CATALOGUE_IDS.resources.hriste
const SEVER_COURT = CATALOGUE_IDS.resources.severCourt1
const MARTIN = PEOPLE_IDS.martinKratky

/** Monday 2 November 2026, 14:00 in Prague (CET): today. The seeded Kurt 4 closure is Wednesday 15:00–18:00. */
const NOW = '2026-11-02T13:00:00.000Z'
const MON = '2026-11-02'
const TUE = '2026-11-03'
const WED = '2026-11-04'
const THU = '2026-11-05'
const FRI = '2026-11-06'
/** Untouched by every other case: the stamps' day. */
const STAMP_DAY = '2026-11-10'
const MINUTE_MS = 60_000

const H = (hhmm: string): number => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const at = (date: string, hhmm: string): Date => instantAt(date, H(hhmm), TZ)
const iso = (date: string, hhmm: string): string => at(date, hhmm).toISOString()
const OPEN_7_22 = [{ startMinute: 420, endMinute: 1320 }]

interface BookInput {
  resourceId: string
  date: string
  from: string
  to: string
  status?: BookingStatus
  activityId?: string
  holdExpiresAt?: Date | null
  origin?: BookingOrigin
  deletedAt?: Date | null
  /** The court-time line of revision 0; null writes no line. */
  priceMinor?: number | null
  /** It reached `confirmed_paid` once: a real payment settles its revision-0 price. */
  paid?: boolean
}

/**
 * Reception-calendar design §4, §5.1, §8.1 (T2): the day, the week and their stamps on jih with a frozen clock, every
 * fixture written as the owner. Martin Krátký (the booking seed's desk profile) books everything.
 */
describe('CalendarController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let policyId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const get = (path: string, query: Record<string, string>, identity: 'test-reception' = 'test-reception') =>
    request(app.getHttpServer()).get(centreUrl('jih', path)).query(query).set(getAuthHeader(identity))

  async function book(tx: OwnerTx, input: BookInput): Promise<string> {
    const status = input.status ?? BookingStatus.confirmed_unpaid
    const order = await tx.order.create({ data: { centreId: JIH, customerProfileId: MARTIN, currency: Currency.CZK } })
    const booking = await tx.booking.create({
      data: {
        centreId: JIH,
        resourceId: input.resourceId,
        activityId: input.activityId ?? ACT.squash,
        orderId: order.id,
        bookerProfileId: MARTIN,
        cancellationPolicyId: policyId,
        status,
        source: 'desk',
        origin: input.origin ?? BookingOrigin.native,
        startsAt: at(input.date, input.from),
        endsAt: at(input.date, input.to),
        holdExpiresAt: input.holdExpiresAt ?? null,
        deletedAt: input.deletedAt ?? null,
        qrToken: randomBytes(32).toString('base64url'),
      },
      select: { id: true },
    })
    const priceMinor = input.priceMinor === undefined ? 30_000 : input.priceMinor
    if (priceMinor !== null) {
      await tx.orderLine.create({
        data: {
          centreId: JIH,
          orderId: order.id,
          bookingId: booking.id,
          kind: OrderLineKind.court_time,
          quantity: 1,
          unitPriceMinor: priceMinor,
          amountMinor: priceMinor,
          vatRateBp: 2100,
        },
      })
      await tx.orderDuePart.create({
        data: {
          centreId: JIH,
          orderId: order.id,
          seq: 1,
          purpose: 'charge',
          amountMinor: priceMinor,
          dueAt: at(input.date, input.to),
        },
      })
    }
    const event = { centreId: JIH, bookingId: booking.id, actorKind: 'system' as const }
    await tx.bookingEvent.create({ data: { ...event, kind: BookingEventKind.created, toStatus: status } })
    if (input.paid)
      await tx.bookingEvent.create({
        data: { ...event, kind: BookingEventKind.status_changed, toStatus: BookingStatus.confirmed_paid },
      })
    await postFixtureLedger(tx, [booking.id])
    return booking.id
  }

  /** A block as the day answers it, Squash, Martin Krátký, unpaid 300 Kč unless overridden. */
  const block = (id: string | undefined, resourceId: string, from: string, to: string, extra: object = {}) => ({
    id,
    version: 0,
    resourceId,
    activityId: ACT.squash,
    activityName: null,
    startMinute: H(from),
    endMinute: H(to),
    status: 'confirmed_unpaid',
    source: 'desk',
    origin: 'native',
    customerName: 'Martin Krátký',
    attention: 'unpaid',
    benefitMark: null,
    checkedIn: false,
    holdExpiresAt: null,
    payment: { state: 'unpaid', outstandingMinor: 30_000 },
    ...extra,
  })
  const paid = { attention: null, payment: { state: 'paid', outstandingMinor: 0 } }
  const resource = (id: string, name: string, hours: object = {}) => ({
    id,
    name,
    surface: 'wood',
    surfaceName: null,
    indoor: true,
    floodlights: false,
    open: OPEN_7_22,
    closures: [],
    bookable: OPEN_7_22,
    ...hours,
  })

  beforeAll(async () => {
    freezeDate(NOW)
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await onJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null }, select: { id: true } })
      policyId = policy.id
      // Shortened and closed days (§2.6, plan P1) and two DST days open around the clock.
      const exception = { centreId: JIH, reason: 'Test' }
      await tx.openingException.createMany({
        data: [
          {
            ...exception,
            resourceId: K1,
            kind: OpeningExceptionKind.changed_hours,
            dateFrom: fromLocalDate(THU),
            dateTo: fromLocalDate(THU),
            opensMinute: H('07:00'),
            closesMinute: H('12:00'),
          },
          {
            ...exception,
            kind: OpeningExceptionKind.closed_day,
            dateFrom: fromLocalDate(FRI),
            dateTo: fromLocalDate(FRI),
          },
          ...['2026-10-25', '2027-03-28'].map((date) => ({
            ...exception,
            kind: OpeningExceptionKind.changed_hours,
            dateFrom: fromLocalDate(date),
            dateTo: fromLocalDate(date),
            opensMinute: 0,
            closesMinute: 1440,
          })),
        ],
      })
    })
  })

  afterAll(async () => {
    jest.useRealTimers()
    await app.close()
  })

  describe('security', () => {
    const routes: [string, Record<string, string>][] = [
      [ACTIVITIES, {}],
      [DAY, { activityId: ACT.squash, date: MON }],
      [DAY_STAMP, { activityId: ACT.squash, date: MON }],
      [WEEK, { activityId: ACT.tenis, resourceId: TENIS_1, date: MON }],
      [WEEK_STAMP, { activityId: ACT.tenis, resourceId: TENIS_1, date: MON }],
    ]
    const url = (path: string, query: Record<string, string>) =>
      `${centreUrl('jih', path)}?${new URLSearchParams(query).toString()}`

    it.each(routes)('%s is reception and up, no-store, never for foreign staff or support', async (path, query) => {
      await expectStaffProtected(app, 'get', url(path, query), { minRole: StaffRoleEnum.RECEPTION })
      const reception = await get(path, query)
      expect({ status: reception.status, cache: reception.headers['cache-control'] }).toEqual({
        status: 200,
        cache: 'no-store',
      })
      const sever = await request(app.getHttpServer()).get(url(path, query)).set(getAuthHeader('test-sever-reception'))
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await request(app.getHttpServer())
          .get(url(path, query))
          .set(getAuthHeader('test-platform-admin'))
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it("answers 404 for another centre's activity or resource (XC-3)", async () => {
      await expectForeignCentre404(app, 'get', url(DAY, { activityId: ACT.severTennis, date: MON }))
      await expectForeignCentre404(app, 'get', url(DAY_STAMP, { activityId: ACT.severTennis, date: MON }))
      const week = { activityId: ACT.tenis, resourceId: SEVER_COURT, date: MON }
      await expectForeignCentre404(app, 'get', url(WEEK, week))
      await expectForeignCentre404(app, 'get', url(WEEK_STAMP, week))
    })

    it('validates the queries (whitelist, dates, ids)', async () => {
      const empty = await get(DAY, {})
      expect({ status: empty.status, body: empty.body }).toEqual({
        status: 400,
        body: invalid(['activityId must be a UUID', 'date must be a calendar date YYYY-MM-DD.']),
      })
      const extra = await get(DAY, { activityId: ACT.squash, date: '2026-02-30', status: 'held' })
      expect({ status: extra.status, body: extra.body }).toEqual({
        status: 400,
        body: invalid(['property status should not exist', 'date must be a calendar date YYYY-MM-DD.']),
      })
      const week = await get(WEEK, { activityId: ACT.tenis, date: MON })
      expect({ status: week.status, body: week.body }).toEqual({
        status: 400,
        body: invalid(['resourceId must be a UUID']),
      })
    })

    it('answers 400 RESOURCE_NOT_FOR_ACTIVITY for a court of another activity', async () => {
      for (const path of [WEEK, WEEK_STAMP]) {
        const res = await get(path, { activityId: ACT.tenis, resourceId: K1, date: MON })
        expect({ status: res.status, body: res.body }).toEqual({
          status: 400,
          body: {
            statusCode: 400,
            code: 'RESOURCE_NOT_FOR_ACTIVITY',
            message: 'The resource does not serve the activity.',
          },
        })
      }
    })
  })

  describe(`[GET] ${ACTIVITIES}`, () => {
    it('lists the live activities with their desk lengths and live courts in display order', async () => {
      const res = await get(ACTIVITIES, {}).expect(200)
      const squash = res.body.find((a: { id: string }) => a.id === ACT.squash)
      const tenis = res.body.find((a: { id: string }) => a.id === ACT.tenis)
      expect(res.body.map((a: { name: string }) => a.name)).toEqual([
        'Squash',
        'Badminton',
        'Padel',
        'Tenis',
        'Beach volejbal',
        'Nohejbal',
      ])
      expect(squash).toEqual({
        id: ACT.squash,
        name: 'Squash',
        sportPreset: 'squash',
        archived: false,
        slotMinutes: 30,
        minMinutes: 30,
        maxMinutes: 120,
        deskMinutes: [30, 60, 90, 120],
        resources: [K1, K2, K3, K4, K5, K6].map((id, i) => ({
          id,
          name: `Kurt ${String(i + 1)}`,
          surface: 'wood',
          surfaceName: null,
          indoor: true,
          floodlights: false,
        })),
      })
      expect({ deskMinutes: tenis.deskMinutes, courts: tenis.resources.map((r: { name: string }) => r.name) }).toEqual({
        deskMinutes: [60, 120],
        courts: ['Kurt 1', 'Kurt 2', 'Kurt 3', 'Kurt 4', 'Kurt 5'],
      })
    })
  })

  describe(`[GET] ${DAY}`, () => {
    const ids: Record<string, string> = {}

    beforeAll(async () => {
      const now = new Date(NOW)
      await onJih(async (tx) => {
        ids.history = await book(tx, {
          resourceId: K5,
          date: MON,
          from: '07:00',
          to: '08:00',
          status: BookingStatus.completed,
          origin: BookingOrigin.imported_history,
        })
        ids.played = await book(tx, {
          resourceId: K1,
          date: MON,
          from: '08:00',
          to: '09:00',
          status: BookingStatus.completed,
          paid: true,
        })
        ids.noShow = await book(tx, {
          resourceId: K2,
          date: MON,
          from: '08:30',
          to: '09:30',
          status: BookingStatus.no_show,
        })
        ids.playedUnpaid = await book(tx, {
          resourceId: K1,
          date: MON,
          from: '09:00',
          to: '10:00',
          status: BookingStatus.completed,
        })
        ids.checkedIn = await book(tx, {
          resourceId: K2,
          date: MON,
          from: '13:30',
          to: '14:30',
          status: BookingStatus.checked_in,
          paid: true,
        })
        ids.held = await book(tx, {
          resourceId: K3,
          date: MON,
          from: '15:00',
          to: '16:00',
          status: BookingStatus.held,
          holdExpiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
        })
        // Never shown: a stale hold, a cancelled booking, a deleted one.
        await book(tx, {
          resourceId: K3,
          date: MON,
          from: '16:00',
          to: '16:30',
          status: BookingStatus.held,
          holdExpiresAt: new Date(now.getTime() - MINUTE_MS),
        })
        await book(tx, { resourceId: K3, date: MON, from: '17:00', to: '18:00', status: BookingStatus.cancelled })
        await book(tx, { resourceId: K4, date: MON, from: '18:00', to: '19:00', deletedAt: now })
        ids.unpaid = await book(tx, { resourceId: K4, date: MON, from: '18:30', to: '19:30' })
        // Moved once (design §2.4): paid 300 Kč at revision 0, now 400 Kč at revision 1; 100 Kč outstanding.
        ids.moved = await book(tx, {
          resourceId: K6,
          date: MON,
          from: '19:00',
          to: '20:00',
          status: BookingStatus.confirmed_paid,
          paid: true,
        })
        const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: ids.moved }, select: { orderId: true } })
        const line = { centreId: JIH, orderId, bookingId: ids.moved, quantity: 1, vatRateBp: 2100, revision: 1 }
        await tx.orderLine.createMany({
          data: [
            { ...line, kind: OrderLineKind.reversal, unitPriceMinor: -30_000, amountMinor: -30_000 },
            { ...line, kind: OrderLineKind.court_time, unitPriceMinor: 40_000, amountMinor: 40_000 },
          ],
        })
        ids.paid = await book(tx, {
          resourceId: K6,
          date: MON,
          from: '20:00',
          to: '21:00',
          status: BookingStatus.confirmed_paid,
          paid: true,
        })
        // A booking of another activity on a shared court (Kurt 5: Tenis and Nohejbal).
        ids.nohejbal = await book(tx, {
          resourceId: HRISTE,
          activityId: ACT.nohejbal,
          date: TUE,
          from: '10:00',
          to: '11:00',
        })
        ids.tenisOnHriste = await book(tx, {
          resourceId: HRISTE,
          activityId: ACT.tenis,
          date: TUE,
          from: '11:00',
          to: '12:00',
        })
        ids.closure = await book(tx, { resourceId: K4, date: WED, from: '16:00', to: '17:00' })
        ids.outside = await book(tx, { resourceId: K1, date: THU, from: '15:00', to: '16:00' })
        ids.closedDay = await book(tx, { resourceId: K2, date: FRI, from: '18:00', to: '19:00' })
      })
    })

    it("shows today's Squash: every court, the shown bookings with their marks, the clock and the grid", async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: MON }).expect(200)
      const stamp = await get(DAY_STAMP, { activityId: ACT.squash, date: MON }).expect(200)
      expect(res.body.grid).toHaveLength(30)
      expect(res.body).toEqual({
        activityId: ACT.squash,
        date: MON,
        state: 'open',
        slotMinutes: 30,
        span: { startMinute: 420, endMinute: 1320 },
        nowMinute: H('14:00'),
        serverNow: NOW,
        stamp: stamp.body.stamp,
        grid: expect.arrayContaining([
          { minute: 420, startsAt: iso(MON, '07:00') },
          { minute: 1290, startsAt: iso(MON, '21:30') },
        ]),
        resources: [K1, K2, K3, K4, K5, K6].map((id, i) => resource(id, `Kurt ${String(i + 1)}`)),
        bookings: [
          block(ids.history, K5, '07:00', '08:00', {
            payment: { state: 'paid', outstandingMinor: 0 },
            status: 'completed',
            origin: 'imported_history',
            attention: null,
          }),
          block(ids.played, K1, '08:00', '09:00', { status: 'completed', ...paid }),
          block(ids.noShow, K2, '08:30', '09:30', { status: 'no_show', attention: 'no_show' }),
          block(ids.playedUnpaid, K1, '09:00', '10:00', { status: 'completed' }),
          block(ids.checkedIn, K2, '13:30', '14:30', { status: 'checked_in', checkedIn: true, ...paid }),
          block(ids.held, K3, '15:00', '16:00', {
            status: 'held',
            attention: null,
            holdExpiresAt: new Date(new Date(NOW).getTime() + 10 * MINUTE_MS).toISOString(),
          }),
          block(ids.unpaid, K4, '18:30', '19:30'),
          block(ids.moved, K6, '19:00', '20:00', {
            status: 'confirmed_paid',
            payment: { state: 'partly_paid', outstandingMinor: 10_000 },
          }),
          block(ids.paid, K6, '20:00', '21:00', { status: 'confirmed_paid', ...paid }),
        ],
      })
    })

    it("shows another activity's booking on a shared court with its name", async () => {
      const res = await get(DAY, { activityId: ACT.tenis, date: TUE }).expect(200)
      expect(res.body.bookings).toEqual([
        block(ids.nohejbal, HRISTE, '10:00', '11:00', { activityId: ACT.nohejbal, activityName: 'Nohejbal' }),
        block(ids.tenisOnHriste, HRISTE, '11:00', '12:00', { activityId: ACT.tenis }),
      ])
      expect(res.body.nowMinute).toBeNull()
    })

    it('draws a closure with its reason and flags the booking under it (RES-7)', async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: WED }).expect(200)
      expect(res.body.resources[3]).toEqual(
        resource(K4, 'Kurt 4', {
          closures: [
            {
              closureId: CATALOGUE_IDS.closures.squashKurt4Floor,
              startMinute: H('15:00'),
              endMinute: H('18:00'),
              reasonKind: 'repair',
              reason: 'Oprava podlahy',
            },
          ],
          bookable: [
            { startMinute: 420, endMinute: H('15:00') },
            { startMinute: H('18:00'), endMinute: 1320 },
          ],
        }),
      )
      expect(res.body.bookings).toEqual([block(ids.closure, K4, '16:00', '17:00', { attention: 'closure' })])
    })

    it('flags a booking left outside shortened hours (§2.6)', async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: THU }).expect(200)
      const shortened = [{ startMinute: 420, endMinute: 720 }]
      expect(res.body.resources[0]).toEqual(resource(K1, 'Kurt 1', { open: shortened, bookable: shortened }))
      expect(res.body.bookings).toEqual([block(ids.outside, K1, '15:00', '16:00', { attention: 'outside_hours' })])
    })

    it('keeps a closed day with bookings drawn: the span covers them (plan P1)', async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: FRI }).expect(200)
      expect({
        state: res.body.state,
        span: res.body.span,
        grid: res.body.grid,
        open: res.body.resources.map((r: { open: unknown[] }) => r.open),
        bookings: res.body.bookings,
      }).toEqual({
        state: 'closed',
        span: { startMinute: H('18:00'), endMinute: H('19:00') },
        grid: [
          { minute: H('18:00'), startsAt: iso(FRI, '18:00') },
          { minute: H('18:30'), startsAt: iso(FRI, '18:30') },
        ],
        open: [[], [], [], [], [], []],
        bookings: [block(ids.closedDay, K2, '18:00', '19:00', { attention: 'outside_hours' })],
      })
    })

    it('answers a closed day without bookings with no span and no grid', async () => {
      const res = await get(DAY, { activityId: ACT.squash, date: '2027-01-01' }).expect(200)
      expect({ state: res.body.state, span: res.body.span, grid: res.body.grid, bookings: res.body.bookings }).toEqual({
        state: 'closed',
        span: null,
        grid: [],
        bookings: [],
      })
    })

    it('has as many rows as a DST day has (25 h in autumn, 23 h in spring)', async () => {
      const autumn = await get(DAY, { activityId: ACT.squash, date: '2026-10-25' }).expect(200)
      expect(autumn.body.span).toEqual({ startMinute: 0, endMinute: 1440 })
      expect(autumn.body.grid).toHaveLength(50)
      expect(autumn.body.grid.slice(3, 8)).toEqual([
        { minute: 90, startsAt: '2026-10-24T23:30:00.000Z' },
        { minute: 120, startsAt: '2026-10-25T00:00:00.000Z' },
        { minute: 150, startsAt: '2026-10-25T00:30:00.000Z' },
        { minute: 120, startsAt: '2026-10-25T01:00:00.000Z' },
        { minute: 150, startsAt: '2026-10-25T01:30:00.000Z' },
      ])
      const spring = await get(DAY, { activityId: ACT.squash, date: '2027-03-28' }).expect(200)
      expect(spring.body.grid).toHaveLength(46)
      expect(spring.body.grid.slice(3, 5)).toEqual([
        { minute: 90, startsAt: '2027-03-28T00:30:00.000Z' },
        { minute: 180, startsAt: '2027-03-28T01:00:00.000Z' },
      ])
      expect(spring.body.resources[0].open).toEqual([{ startMinute: 0, endMinute: 1440 }])
    })
  })

  /**
   * Breaker S1: an archive is refused while bookings are still to come, so an archived activity or court holds history;
   * its days stay readable. The test's own sport with two courts, one archived, on a past day.
   */
  describe('archived activities and courts', () => {
    const PAST = '2026-10-20'
    const LATER = '2026-10-21'
    const own: Record<string, string> = {}
    const courtOf = (id: string, name: string) => ({
      id,
      name,
      surface: null,
      surfaceName: null,
      indoor: true,
      floodlights: false,
    })

    /** A sport of the test's own, its courts after every seeded one. */
    async function ownSport(tx: OwnerTx, name: string, courts: string[]) {
      const sortOrder = 900 + Object.keys(own).length
      const { id: activityId } = await tx.activity.create({
        data: {
          centreId: JIH,
          name,
          sortOrder,
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 60,
          offeredMinutes: [60],
          horizonDays: 14,
        },
        select: { id: true },
      })
      const courtIds: string[] = []
      for (const [index, courtName] of courts.entries()) {
        const { id } = await tx.resource.create({
          data: { centreId: JIH, name: courtName, sortOrder: sortOrder + index, indoor: true },
          select: { id: true },
        })
        await tx.resourceActivity.create({ data: { centreId: JIH, resourceId: id, activityId } })
        courtIds.push(id)
      }
      return { activityId, courtIds }
    }

    beforeAll(async () => {
      await onJih(async (tx) => {
        const { activityId, courtIds } = await ownSport(tx, 'Archivní sport', ['Hala A', 'Hala B'])
        own.activity = activityId
        ;[own.live = '', own.gone = ''] = courtIds
        const ours = { activityId, date: PAST, from: '10:00', to: '11:00' }
        own.onLive = await book(tx, { ...ours, resourceId: own.live })
        own.onGone = await book(tx, { ...ours, resourceId: own.gone })
        await tx.resource.update({ where: { id: own.gone }, data: { archivedAt: new Date(NOW) } })
        await tx.activity.update({ where: { id: activityId }, data: { archivedAt: new Date(NOW) } })
      })
    })

    const archive = (path: string) =>
      request(app.getHttpServer())
        .post(centreUrl('jih', `/${CATALOGUE_TAG}/${path}/${ARCHIVE_PATH}`))
        .set(getAuthHeader('test-centre-admin'))

    it('refuses to archive an activity or court while a booking is still to come, with the count', async () => {
      const sport = await onJih(async (tx) => {
        const { activityId, courtIds } = await ownSport(tx, 'Sport s rezervací', ['Hala C'])
        return { activityId, resourceId: courtIds[0] ?? '' }
      })
      const upcoming = await onJih((tx) => book(tx, { ...sport, date: '2026-11-20', from: '10:00', to: '11:00' }))
      await onJih((tx) =>
        book(tx, {
          ...sport,
          date: '2026-11-21',
          from: '10:00',
          to: '11:00',
          status: BookingStatus.held,
          holdExpiresAt: new Date(new Date(NOW).getTime() - MINUTE_MS),
        }),
      )
      const activityPath = `${CATALOGUE_ACTIVITIES_PATH}/${sport.activityId}`
      const resourcePath = `${RESOURCES_PATH}/${sport.resourceId}`
      const refused = [await archive(activityPath), await archive(resourcePath)]
      expect(refused.map((res) => ({ status: res.status, body: res.body }))).toEqual([
        {
          status: 409,
          body: {
            statusCode: 409,
            code: 'CATALOGUE_ITEM_HAS_BOOKINGS',
            message: 'The activity has upcoming bookings.',
            details: ['1'],
          },
        },
        {
          status: 409,
          body: {
            statusCode: 409,
            code: 'CATALOGUE_ITEM_HAS_BOOKINGS',
            message: 'The resource has upcoming bookings.',
            details: ['1'],
          },
        },
      ])
      await onJih((tx) => tx.booking.update({ where: { id: upcoming }, data: { status: BookingStatus.cancelled } }))
      await archive(resourcePath).expect(200)
      await archive(activityPath).expect(200)
    })

    const ownBlock = (id: string | undefined, resourceId: string | undefined) =>
      block(id, resourceId ?? '', '10:00', '11:00', { activityId: own.activity, attention: 'outside_hours' })

    it('lists the archived activity after the live ones, with its live courts', async () => {
      const res = await get(ACTIVITIES, {}).expect(200)
      const list = res.body as { id: string; archived: boolean }[]
      expect(list.filter((a) => a.id === own.activity)).toEqual([
        {
          id: own.activity,
          name: 'Archivní sport',
          sportPreset: null,
          archived: true,
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 60,
          deskMinutes: [60],
          resources: [courtOf(own.live ?? '', 'Hala A')],
        },
      ])
      const firstArchived = list.findIndex((a) => a.archived)
      expect(list.slice(firstArchived).every((a) => a.archived)).toBe(true)
    })

    it('leaves out an archived activity whose bookings the day view would not show', async () => {
      const hidden = await onJih(async (tx) => {
        const { activityId, courtIds } = await ownSport(tx, 'Sport bez historie', ['Hala D'])
        const ours = { activityId, resourceId: courtIds[0] ?? '', date: PAST }
        await book(tx, { ...ours, from: '08:00', to: '09:00', status: BookingStatus.cancelled })
        await book(tx, { ...ours, from: '09:00', to: '10:00', status: BookingStatus.expired })
        await book(tx, {
          ...ours,
          from: '10:00',
          to: '11:00',
          status: BookingStatus.held,
          holdExpiresAt: new Date(new Date(NOW).getTime() - MINUTE_MS),
        })
        await book(tx, { ...ours, from: '11:00', to: '12:00', origin: BookingOrigin.imported_history })
        await tx.activity.update({ where: { id: activityId }, data: { archivedAt: new Date(NOW) } })
        return activityId
      })
      const res = await get(ACTIVITIES, {}).expect(200)
      const ids = (res.body as { id: string }[]).map((a) => a.id)
      expect({ hidden: ids.includes(hidden), shown: ids.includes(own.activity ?? '') }).toEqual({
        hidden: false,
        shown: true,
      })
    })

    it("shows the archived activity's day, the archived court with a booking that day included", async () => {
      const res = await get(DAY, { activityId: own.activity ?? '', date: PAST }).expect(200)
      const closed = { open: [], closures: [], bookable: [] }
      expect({ state: res.body.state, resources: res.body.resources, bookings: res.body.bookings }).toEqual({
        state: 'closed',
        resources: [
          { ...courtOf(own.live ?? '', 'Hala A'), ...closed },
          { ...courtOf(own.gone ?? '', 'Hala B'), ...closed },
        ],
        bookings: [ownBlock(own.onLive, own.live), ownBlock(own.onGone, own.gone)],
      })
      const later = await get(DAY, { activityId: own.activity ?? '', date: LATER }).expect(200)
      expect(later.body.resources.map((r: { id: string }) => r.id)).toEqual([own.live])
      await get(DAY_STAMP, { activityId: own.activity ?? '', date: PAST }).expect(200)
    })

    it("shows the archived court's week", async () => {
      const query = { activityId: own.activity ?? '', resourceId: own.gone ?? '', date: PAST }
      const res = await get(WEEK, query).expect(200)
      expect({ resource: res.body.resource, bookings: res.body.bookings }).toEqual({
        resource: courtOf(own.gone ?? '', 'Hala B'),
        bookings: [{ ...ownBlock(own.onGone, own.gone), date: PAST }],
      })
      await get(WEEK_STAMP, query).expect(200)
    })
  })

  describe(`[GET] ${WEEK}`, () => {
    const ids: Record<string, string> = {}

    beforeAll(async () => {
      await onJih(async (tx) => {
        const tenis = { resourceId: TENIS_1, activityId: ACT.tenis }
        await book(tx, { ...tenis, date: '2026-10-24', from: '10:00', to: '11:00' })
        ids.friday = await book(tx, { ...tenis, date: '2026-10-30', from: '18:00', to: '19:00' })
        ids.sunday = await book(tx, { ...tenis, date: '2026-11-01', from: '10:00', to: '12:00', paid: true })
        await book(tx, { ...tenis, date: MON, from: '10:00', to: '11:00' })
        await book(tx, { resourceId: court(14), activityId: ACT.tenis, date: '2026-10-30', from: '18:00', to: '19:00' })
      })
    })

    it('shows the court Monday to Sunday across a month end, with the week span and per-day grids', async () => {
      const res = await get(WEEK, { activityId: ACT.tenis, resourceId: TENIS_1, date: '2026-11-01' }).expect(200)
      const stamp = await get(WEEK_STAMP, { activityId: ACT.tenis, resourceId: TENIS_1, date: '2026-10-28' })
      const dates = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']
      const weekend = [{ startMinute: 480, endMinute: 1320 }]
      expect({ ...res.body, days: undefined }).toEqual({
        activityId: ACT.tenis,
        resource: { id: TENIS_1, name: 'Kurt 1', surface: 'clay', surfaceName: null, indoor: false, floodlights: true },
        weekStart: '2026-10-26',
        todayDate: MON,
        slotMinutes: 60,
        span: { startMinute: 420, endMinute: 1320 },
        nowMinute: null,
        serverNow: NOW,
        stamp: stamp.body.stamp,
        bookings: [
          { ...block(ids.friday, TENIS_1, '18:00', '19:00', { activityId: ACT.tenis }), date: '2026-10-30' },
          {
            ...block(ids.sunday, TENIS_1, '10:00', '12:00', { activityId: ACT.tenis, ...paid }),
            date: '2026-11-01',
          },
        ],
      })
      expect(
        res.body.days.map((d: { date: string; state: string; open: unknown; grid: unknown[] }) => ({
          date: d.date,
          state: d.state,
          open: d.open,
          rows: d.grid.length,
        })),
      ).toEqual(dates.map((date, i) => ({ date, state: 'open', open: i < 5 ? OPEN_7_22 : weekend, rows: 15 })))
      expect(res.body.days[6].grid[0]).toEqual({ minute: 420, startsAt: iso('2026-11-01', '07:00') })
    })

    it("knows today's minute when the week holds today", async () => {
      const res = await get(WEEK, { activityId: ACT.tenis, resourceId: TENIS_1, date: '2026-11-08' }).expect(200)
      expect({ weekStart: res.body.weekStart, nowMinute: res.body.nowMinute }).toEqual({
        weekStart: MON,
        nowMinute: H('14:00'),
      })
    })
  })

  describe('stamps', () => {
    const day = { activityId: ACT.squash, date: STAMP_DAY }
    const week = { activityId: ACT.squash, resourceId: K1, date: STAMP_DAY }
    const dayStamp = async () => (await get(DAY_STAMP, day).expect(200)).body.stamp as string
    const weekStamp = async () => (await get(WEEK_STAMP, week).expect(200)).body.stamp as string

    /** The frozen clock moves on before every write: `updated_at` is the client's clock, and the stamp reads it. */
    let clock = new Date(NOW).getTime()
    const advance = (ms = 1_000) => {
      clock += ms
      freezeDate(new Date(clock).toISOString())
    }
    const write = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => {
      advance()
      return onJih(fn)
    }

    it("is the view's own stamp, 16 hex characters, stable while nothing changes", async () => {
      const first = await dayStamp()
      expect(first).toMatch(/^[0-9a-f]{16}$/)
      expect((await get(DAY, day).expect(200)).body.stamp).toBe(first)
      expect(await dayStamp()).toBe(first)
      expect((await get(WEEK, week).expect(200)).body.stamp).toBe(await weekStamp())
    })

    it('changes on an insert, a status change and a move out of the window; not for other courts or days', async () => {
      const start = await dayStamp()
      const startWeek = await weekStamp()
      await write((tx) => book(tx, { resourceId: BADMINTON_1, activityId: ACT.badminton, ...slot('10:00', '11:00') }))
      await write((tx) => book(tx, { resourceId: K2, date: '2026-11-11', from: '10:00', to: '11:00' }))
      expect(await dayStamp()).toBe(start)
      const id = await write((tx) => book(tx, { resourceId: K2, ...slot('10:00', '11:00') }))
      const inserted = await dayStamp()
      expect(inserted).not.toBe(start)
      expect(await weekStamp()).toBe(startWeek)
      await write((tx) => tx.booking.update({ where: { id }, data: { status: BookingStatus.cancelled } }))
      const cancelled = await dayStamp()
      expect(cancelled).not.toBe(inserted)
      await write((tx) =>
        tx.booking.update({
          where: { id },
          data: { startsAt: at('2026-11-12', '10:00'), endsAt: at('2026-11-12', '11:00') },
        }),
      )
      expect(await dayStamp()).not.toBe(cancelled)
      await write((tx) => book(tx, { resourceId: K1, ...slot('12:00', '13:00') }))
      expect(await weekStamp()).not.toBe(startWeek)
    })

    it('changes when a hold goes stale, without a write', async () => {
      await write((tx) =>
        book(tx, {
          resourceId: K3,
          ...slot('12:00', '13:00'),
          status: BookingStatus.held,
          holdExpiresAt: new Date(clock + 5 * MINUTE_MS),
        }),
      )
      const live = await dayStamp()
      advance(MINUTE_MS)
      expect(await dayStamp()).toBe(live)
      advance(10 * MINUTE_MS)
      expect(await dayStamp()).not.toBe(live)
    })

    it('changes when a closure is saved and when it is soft-deleted', async () => {
      const start = await dayStamp()
      const closure = await write((tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId: K5,
            startsAt: at(STAMP_DAY, '09:00'),
            endsAt: at(STAMP_DAY, '10:00'),
            reasonKind: 'other',
            reason: 'Test',
          },
        }),
      )
      const saved = await dayStamp()
      expect(saved).not.toBe(start)
      await write((tx) => tx.resourceClosure.update({ where: { id: closure.id }, data: { deletedAt: new Date() } }))
      expect(await dayStamp()).not.toBe(saved)
    })
  })
})

/** A window on the stamps' day. */
function slot(from: string, to: string): { date: string; from: string; to: string } {
  return { date: STAMP_DAY, from, to }
}
