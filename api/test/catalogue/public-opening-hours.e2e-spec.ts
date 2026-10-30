import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { OpeningExceptionKind } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { addDays, fromLocalDate, instantAt, todayIn, weekdayOf } from '../../src/catalogue/availability/local-time'
import { OPENING_HOURS_TAG, PUBLIC_PATH } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const PUBLIC_HOURS = `/${OPENING_HOURS_TAG}/${PUBLIC_PATH}`
const PUBLIC_HEADERS = { 'cache-control': 'private, no-cache', vary: 'Host, X-Forwarded-Host' }
const JIH = CENTRE_IDS.jih
const PRAGUE = 'Europe/Prague'
/** Every exception a test adds carries this reason prefix, so `afterEach` can remove exactly those. */
const TEST_REASON = 'T4 '
/** Wednesday 2026-11-04, 12:00 in Prague and Bratislava: "today" never straddles a local midnight while the spec runs. */
const NOW = '2026-11-04T11:00:00.000Z'

const H = (hour: number): number => hour * 60
/** jih's seeded week (design §9): Po–Pá 7:00–22:00, So–Ne 8:00–22:00. */
const JIH_WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  ranges: [{ opensMinute: weekday <= 5 ? H(7) : H(8), closesMinute: H(22) }],
}))

interface ExceptionSeed {
  kind: OpeningExceptionKind
  from: number
  to?: number
  hours?: [number, number]
  resourceId?: string
  deleted?: boolean
}

describe('PublicOpeningHoursController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let today: string

  beforeAll(async () => {
    freezeDate(NOW)
    app = await createTestApp()
    db = await seedTestCentres(app)
  })

  beforeEach(async () => {
    await seedCatalogue(db)
    today = todayIn(PRAGUE)
    expect(today).toBe('2026-11-04')
  })

  afterEach(async () => {
    await inCentre(db, JIH, (tx) => tx.openingException.deleteMany({ where: { reason: { startsWith: TEST_REASON } } }))
  })

  afterAll(async () => {
    await app.close()
    jest.useRealTimers()
  })

  const getPublic = (slug: string) => request(app.getHttpServer()).get(centreUrl(slug, PUBLIC_HOURS))

  /** Hides the seeded holidays, whose distance from today moves with the calendar. */
  const hideSeededExceptions = (tx: OwnerTx) =>
    tx.openingException.updateMany({
      where: { reason: { not: { startsWith: TEST_REASON } } },
      data: { deletedAt: new Date() },
    })

  /** Exceptions `from`…`to` days from today. */
  const addExceptions = (seeds: ExceptionSeed[]) =>
    inCentre(db, JIH, async (tx) => {
      await hideSeededExceptions(tx)
      for (const [i, { kind, from, to = from, hours, resourceId = null, deleted = false }] of seeds.entries())
        await tx.openingException.create({
          data: {
            centreId: JIH,
            resourceId,
            kind,
            dateFrom: fromLocalDate(addDays(today, from)),
            dateTo: fromLocalDate(addDays(today, to)),
            opensMinute: hours?.[0] ?? null,
            closesMinute: hours?.[1] ?? null,
            reason: `${TEST_REASON}${String(i)}`,
            deletedAt: deleted ? new Date() : null,
          },
        })
    })

  /** Today's seeded hours as instants. */
  const seededToday = () => {
    const hours = JIH_WEEK[weekdayOf(today) - 1]?.ranges[0]
    if (!hours) throw new Error('jih has hours every day.')
    return [
      { startsAt: instantAt(today, hours.opensMinute, PRAGUE), endsAt: instantAt(today, hours.closesMinute, PRAGUE) },
    ]
  }

  describe('[GET] /opening-hours/public', () => {
    it("answers a guest jih's hours: today, the week in force and the centre exceptions, not cached across centres", async () => {
      await addExceptions([
        { kind: OpeningExceptionKind.changed_hours, from: 0, hours: [H(9), H(12)] },
        { kind: OpeningExceptionKind.closed_day, from: 5, to: 6 },
        { kind: OpeningExceptionKind.public_holiday, from: 90, hours: [H(8), H(20)] },
      ])
      const res = await getPublic('jih').expect(200)
      expect(res.headers).toMatchObject(PUBLIC_HEADERS)
      expect(res.body).toEqual({
        today: {
          date: today,
          ranges: [
            {
              startsAt: instantAt(today, H(9), PRAGUE).toISOString(),
              endsAt: instantAt(today, H(12), PRAGUE).toISOString(),
            },
          ],
          exception: { kind: 'changed_hours', reason: 'T4 0' },
        },
        week: JIH_WEEK,
        exceptions: [
          {
            dateFrom: today,
            dateTo: today,
            kind: 'changed_hours',
            reason: 'T4 0',
            range: { opensMinute: H(9), closesMinute: H(12) },
          },
          { dateFrom: addDays(today, 5), dateTo: addDays(today, 6), kind: 'closed_day', reason: 'T4 1', range: null },
          {
            dateFrom: addDays(today, 90),
            dateTo: addDays(today, 90),
            kind: 'public_holiday',
            reason: 'T4 2',
            range: { opensMinute: H(8), closesMinute: H(20) },
          },
        ],
      })
    })

    it("answers today's weekly hours with no exception when none applies", async () => {
      await addExceptions([])
      const res = await getPublic('jih').expect(200)
      expect(res.body).toEqual({
        today: { date: today, ranges: seededToday().map(isoRange), exception: null },
        week: JIH_WEEK,
        exceptions: [],
      })
    })

    it('answers a closed day as no ranges, with the exception that closes it', async () => {
      await addExceptions([{ kind: OpeningExceptionKind.closed_day, from: -1, to: 1 }])
      const res = await getPublic('jih').expect(200)
      expect(res.body.today).toEqual({ date: today, ranges: [], exception: { kind: 'closed_day', reason: 'T4 0' } })
      // A running exception is listed from its real start.
      expect(res.body.exceptions).toEqual([
        { dateFrom: addDays(today, -1), dateTo: addDays(today, 1), kind: 'closed_day', reason: 'T4 0', range: null },
      ])
    })

    it('lists only centre exceptions that end today or later, start within 90 days and are not deleted', async () => {
      await addExceptions([
        { kind: OpeningExceptionKind.closed_day, from: -3, to: -1 },
        { kind: OpeningExceptionKind.closed_day, from: 91 },
        { kind: OpeningExceptionKind.closed_day, from: 3, resourceId: CATALOGUE_IDS.resources.squashKurt4 },
        { kind: OpeningExceptionKind.closed_day, from: 4, deleted: true },
        { kind: OpeningExceptionKind.closed_day, from: 7 },
      ])
      const res = await getPublic('jih').expect(200)
      expect(res.body.exceptions).toEqual([
        { dateFrom: addDays(today, 7), dateTo: addDays(today, 7), kind: 'closed_day', reason: 'T4 4', range: null },
      ])
      // A resource's exception never changes the centre's day (no resource data).
      expect(res.body.today.exception).toBeNull()
    })

    it('lists at most 10 exceptions, the earliest first', async () => {
      await addExceptions(
        Array.from({ length: 12 }, (_, i) => ({ kind: OpeningExceptionKind.closed_day, from: 30 - 2 * i })),
      )
      const res = await getPublic('jih').expect(200)
      expect(res.body.exceptions.map((e: { dateFrom: string }) => e.dateFrom)).toEqual(
        Array.from({ length: 10 }, (_, i) => addDays(today, 8 + 2 * i)),
      )
    })

    it('carries no resource, closure, staff or audit data: the key set is fixed (design §10.1)', async () => {
      await addExceptions([{ kind: OpeningExceptionKind.public_holiday, from: 2, hours: [H(8), H(20)] }])
      const res = await getPublic('jih').expect(200)
      expect(Object.keys(res.body)).toEqual(['today', 'week', 'exceptions'])
      expect(Object.keys(res.body.today)).toEqual(['date', 'ranges', 'exception'])
      expect(Object.keys(res.body.today.ranges[0])).toEqual(['startsAt', 'endsAt'])
      expect(Object.keys(res.body.week[0])).toEqual(['weekday', 'ranges'])
      expect(Object.keys(res.body.week[0].ranges[0])).toEqual(['opensMinute', 'closesMinute'])
      expect(Object.keys(res.body.exceptions[0])).toEqual(['dateFrom', 'dateTo', 'kind', 'reason', 'range'])
      const text = JSON.stringify(res.body)
      for (const leak of [
        CATALOGUE_IDS.resources.squashKurt4,
        'Oprava podlahy',
        'Kurt',
        'updatedBy',
        'centreId',
        'id"',
      ])
        expect(text).not.toContain(leak)
    })

    it('ignores a garbage token: the card is public', async () => {
      await addExceptions([])
      const res = await getPublic('jih').set({ Authorization: 'Bearer garbage' }).expect(200)
      expect(res.body.week).toEqual(JIH_WEEK)
    })

    it("answers each centre its own hours: sever's week, not jih's (Host-scoped)", async () => {
      const res = await getPublic('sever').expect(200)
      expect(res.headers).toMatchObject(PUBLIC_HEADERS)
      const severToday = todayIn('Europe/Bratislava')
      expect(res.body).toEqual({
        today: {
          date: severToday,
          ranges: [
            {
              startsAt: instantAt(severToday, H(8), 'Europe/Bratislava').toISOString(),
              endsAt: instantAt(severToday, H(21), 'Europe/Bratislava').toISOString(),
            },
          ],
          exception: null,
        },
        week: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          ranges: [{ opensMinute: H(8), closesMinute: H(21) }],
        })),
        exceptions: [],
      })
    })

    it('answers an empty week to a centre without opening hours (the web hides the card)', async () => {
      const res = await getPublic('skript').expect(200)
      expect(res.body).toEqual({
        today: { date: todayIn(PRAGUE), ranges: [], exception: null },
        week: [],
        exceptions: [],
      })
    })

    it('answers 503 CENTRE_SUSPENDED on a suspended centre (ADR-0033) and 404 where no centre resolves', async () => {
      const suspended = await getPublic('zapad').expect(503)
      const unknown = await getPublic('nowhere').expect(404)
      expect([suspended.body, unknown.body]).toEqual([
        { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' },
        { statusCode: 404, code: 'CENTRE_NOT_FOUND', message: expect.any(String) },
      ])
    })
  })
})

const isoRange = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) => ({
  startsAt: startsAt.toISOString(),
  endsAt: endsAt.toISOString(),
})
