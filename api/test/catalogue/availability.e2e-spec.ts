import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { ClosureReasonKind, OpeningExceptionKind } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { AvailabilityService } from '../../src/catalogue/availability/availability.service'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { AVAILABILITY_PATH, CATALOGUE_TAG } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const AVAILABILITY = `/${CATALOGUE_TAG}/${AVAILABILITY_PATH}`
const ACT = CATALOGUE_IDS.activities
const JIH = CENTRE_IDS.jih
/** Every row a test adds carries this reason prefix, so `afterEach` can remove exactly those. */
const TEST_REASON = 'T4 '
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'
/** Wednesday 2026-11-04, 12:00 in Prague: "today" never straddles a local midnight while the spec runs. */
const NOW = '2026-11-04T11:00:00.000Z'
const TODAY = '2026-11-04'

interface InstantRangeBody {
  startsAt: string
  endsAt: string
}
interface ResourceDayBody {
  resourceId: string
  inSeason: boolean
  open: InstantRangeBody[]
  closures: (InstantRangeBody & { closureId: string; reasonKind: string })[]
  bookable: InstantRangeBody[]
}
interface AvailabilityBody {
  timezone: string
  days: { date: string; resources: ResourceDayBody[] }[]
}

/** `items[i]`, which the spec knows exists (noUncheckedIndexedAccess). */
const nth = <T>(items: readonly T[], i: number): T => {
  const item = items[i]
  if (item === undefined) throw new Error(`No item ${String(i)}.`)
  return item
}
const range = (startsAt: string, endsAt: string): InstantRangeBody => ({ startsAt, endsAt })
/** A plain open day: nothing closed, so `open` and `bookable` agree. */
const openDay = (resourceId: string, ranges: InstantRangeBody[]): ResourceDayBody => ({
  resourceId,
  inSeason: true,
  open: ranges,
  closures: [],
  bookable: ranges,
})

describe('AvailabilityController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  /** The seeded resources of each activity, in display order. */
  let squash: string[]
  let badminton: string[]
  let beach: string[]

  const resourcesOf = (activityId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.resource.findMany({
        where: { activities: { some: { activityId } } },
        orderBy: { sortOrder: 'asc' },
        select: { id: true },
      }),
    ).then((rows) => rows.map((row) => row.id))

  beforeAll(async () => {
    freezeDate(NOW)
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    ;[squash, badminton, beach] = await Promise.all([
      resourcesOf(ACT.squash),
      resourcesOf(ACT.badminton),
      resourcesOf(ACT.beach),
    ])
  })

  afterEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      await tx.openingException.deleteMany({ where: { reason: { startsWith: TEST_REASON } } })
      await tx.resourceClosure.deleteMany({ where: { reason: { startsWith: TEST_REASON } } })
      const added = { OR: [{ resourceId: { not: null } }, { validFrom: { not: fromLocalDate('2026-01-01') } }] }
      const schedules = await tx.openingSchedule.findMany({ where: added, select: { id: true } })
      const scheduleIds = schedules.map((schedule) => schedule.id)
      await tx.openingHours.deleteMany({ where: { scheduleId: { in: scheduleIds } } })
      await tx.openingSchedule.deleteMany({ where: { id: { in: scheduleIds } } })
    })
    // Undoes archives and season edits of seeded rows.
    await seedCatalogue(db)
  })

  afterAll(async () => {
    await app.close()
    jest.useRealTimers()
  })

  const get = (query: Record<string, string>, identity: 'test-reception' | 'test-centre-admin' = 'test-reception') =>
    request(app.getHttpServer()).get(centreUrl('jih', AVAILABILITY)).query(query).set(getAuthHeader(identity))

  const availability = async (query: Record<string, string>): Promise<AvailabilityBody> =>
    (await get(query).expect(200)).body as AvailabilityBody

  /** The single day of a one-day query, its resources keyed by id. */
  const day = async (date: string, activityId: string): Promise<Map<string, ResourceDayBody>> => {
    const body = await availability({ from: date, to: date, activityId })
    expect(body.days.map((d) => d.date)).toEqual([date])
    return new Map(nth(body.days, 0).resources.map((resource) => [resource.resourceId, resource]))
  }

  const addException = (
    tx: OwnerTx,
    resourceId: string | null,
    kind: OpeningExceptionKind,
    date: string,
    hours: [number, number] | null,
    deletedAt: Date | null = null,
  ) =>
    tx.openingException.create({
      data: {
        centreId: JIH,
        resourceId,
        kind,
        dateFrom: fromLocalDate(date),
        dateTo: fromLocalDate(date),
        opensMinute: hours?.[0] ?? null,
        closesMinute: hours?.[1] ?? null,
        reason: `${TEST_REASON}${kind}`,
        deletedAt,
      },
    })

  const addSchedule = async (
    tx: OwnerTx,
    resourceId: string | null,
    validFrom: string,
    week: Record<number, [number, number]>,
    usesCentreHours = false,
  ) => {
    const schedule = await tx.openingSchedule.create({
      data: { centreId: JIH, resourceId, validFrom: fromLocalDate(validFrom), usesCentreHours },
    })
    await tx.openingHours.createMany({
      data: Object.entries(week).map(([weekday, [opensMinute, closesMinute]]) => ({
        centreId: JIH,
        scheduleId: schedule.id,
        weekday: Number(weekday),
        opensMinute,
        closesMinute,
      })),
    })
  }

  const everyDay = (hours: [number, number]): Record<number, [number, number]> =>
    Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((weekday) => [weekday, hours]))

  describe('[GET] /catalogue/availability', () => {
    describe('security (design §10.1)', () => {
      const url = centreUrl('jih', `${AVAILABILITY}?from=2027-06-09&to=2027-06-09`)

      it('is a reception route: 401 / 401, 404 for customers and platform admins, 403 without 2FA', async () => {
        await expectStaffProtected(app, 'get', url, { minRole: StaffRoleEnum.RECEPTION })
      })

      it('answers reception and the centre admin with the same body', async () => {
        const reception = await get({ from: '2027-06-09', to: '2027-06-09' }, 'test-reception').expect(200)
        const admin = await get({ from: '2027-06-09', to: '2027-06-09' }, 'test-centre-admin').expect(200)
        expect(admin.body).toEqual(reception.body)
        expect(nth((reception.body as AvailabilityBody).days, 0).resources).toHaveLength(19)
      })

      it("answers another centre's staff member the unknown-route 404", async () => {
        const res = await request(app.getHttpServer()).get(url).set(getAuthHeader('test-sever-admin')).expect(404)
        expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
      })

      it("answers 404 for another centre's activity or resource in the query (XC-3)", async () => {
        const query = `${AVAILABILITY}?from=2027-06-09&to=2027-06-09`
        await expectForeignCentre404(app, 'get', centreUrl('jih', `${query}&activityId=${ACT.severTennis}`))
        await expectForeignCentre404(
          app,
          'get',
          centreUrl('jih', `${query}&resourceId=${CATALOGUE_IDS.resources.severCourt1}`),
        )
        await expectForeignCentre404(app, 'get', centreUrl('jih', `${query}&activityId=${UNKNOWN_ID}`))
        await expectForeignCentre404(app, 'get', centreUrl('jih', `${query}&resourceId=${UNKNOWN_ID}`))
      })

      it('answers 503 CENTRE_SUSPENDED on a suspended centre (ADR-0033)', async () => {
        const res = await request(app.getHttpServer())
          .get(centreUrl('zapad', `${AVAILABILITY}?from=2027-06-09&to=2027-06-09`))
          .set(getAuthHeader('test-reception'))
          .expect(503)
        expect(res.body).toEqual({ statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' })
      })
    })

    describe('validation', () => {
      it('refuses a window ending before it starts, or longer than 31 days, with INVALID_TIME_WINDOW', async () => {
        const backwards = await get({ from: '2027-06-10', to: '2027-06-09' }).expect(400)
        expect(backwards.body).toEqual({
          statusCode: 400,
          code: 'INVALID_TIME_WINDOW',
          message: 'The window must not end before it starts.',
        })
        const long = await get({ from: '2027-06-01', to: '2027-07-02' }).expect(400)
        expect(long.body).toEqual({
          statusCode: 400,
          code: 'INVALID_TIME_WINDOW',
          message: 'The window must span at most 31 days.',
        })
        const longest = await availability({ from: '2027-06-01', to: '2027-07-01', activityId: ACT.padel })
        expect(longest.days).toHaveLength(31)
      })

      it('refuses a window of a century before building its dates (review: date-range DoS)', async () => {
        const started = performance.now()
        const res = await get({ from: '2000-01-01', to: '2100-12-31' }).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'INVALID_TIME_WINDOW',
          message: 'The window must span at most 31 days.',
        })
        expect(performance.now() - started).toBeLessThan(1000)
      })

      it('refuses dates outside the calendar, unknown properties, a bad audience and a customer query without an activity', async () => {
        const res = await get({ from: '2027-02-29', to: '2027-13-01', audience: 'guest', foo: '1' }).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details: [
            'property foo should not exist',
            'from must be a calendar date YYYY-MM-DD.',
            'to must be a calendar date YYYY-MM-DD.',
            'audience must be one of the following values: staff, customer',
          ],
        })
        const customer = await get({ from: '2027-06-09', to: '2027-06-09', audience: 'customer' }).expect(400)
        expect(customer.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details: ['activityId must be a UUID'],
        })
        const notUuid = await get({ from: '2027-06-09', to: '2027-06-09', resourceId: 'kurt-1' }).expect(400)
        expect(notUuid.body.details).toEqual(['resourceId must be a UUID'])
      })
    })

    describe('precedence (design §7)', () => {
      it('1: outside its season a resource is closed, even under its own exception (RES-3)', async () => {
        await inCentre(db, JIH, (tx) =>
          addException(tx, nth(beach, 0), OpeningExceptionKind.changed_hours, '2027-01-15', [600, 720]),
        )
        const body = await availability({ from: '2027-01-15', to: '2027-01-15', activityId: ACT.beach })
        expect(body).toEqual({
          timezone: 'Europe/Prague',
          days: [
            {
              date: '2027-01-15',
              resources: beach.map((resourceId) => ({
                resourceId,
                inSeason: false,
                open: [],
                closures: [],
                bookable: [],
              })),
            },
          ],
        })
        // In season (0501–0930) the seeded hours apply: Thursday 7:00–22:00, summer time.
        const june = await day('2027-06-10', ACT.beach)
        expect(june.get(nth(beach, 1))).toEqual(
          openDay(nth(beach, 1), [range('2027-06-10T05:00:00.000Z', '2027-06-10T20:00:00.000Z')]),
        )
      })

      it('wraps a season over the year end: 1001–0430 is in season in January, out of season in June', async () => {
        await inCentre(db, JIH, (tx) =>
          tx.resource.update({ where: { id: nth(beach, 0) }, data: { seasonStartMmdd: 1001, seasonEndMmdd: 430 } }),
        )
        const january = await day('2027-01-15', ACT.beach)
        expect(january.get(nth(beach, 0))).toEqual(
          openDay(nth(beach, 0), [range('2027-01-15T06:00:00.000Z', '2027-01-15T21:00:00.000Z')]),
        )
        expect(january.get(nth(beach, 1))?.inSeason).toBe(false)
        const june = await day('2027-06-10', ACT.beach)
        expect(june.get(nth(beach, 0))).toEqual({
          resourceId: nth(beach, 0),
          inSeason: false,
          open: [],
          closures: [],
          bookable: [],
        })
        expect(june.get(nth(beach, 1))?.inSeason).toBe(true)
      })

      it("2: the resource's own exception beats the centre's public holiday", async () => {
        await inCentre(db, JIH, (tx) =>
          addException(tx, nth(squash, 0), OpeningExceptionKind.changed_hours, '2027-05-01', [600, 720]),
        )
        const may = await day('2027-05-01', ACT.squash)
        expect(may.get(nth(squash, 0))).toEqual(
          openDay(nth(squash, 0), [range('2027-05-01T08:00:00.000Z', '2027-05-01T10:00:00.000Z')]),
        )
        // The seeded centre holiday: 8:00–20:00.
        expect(may.get(nth(squash, 1))).toEqual(
          openDay(nth(squash, 1), [range('2027-05-01T06:00:00.000Z', '2027-05-01T18:00:00.000Z')]),
        )
      })

      it("2: a resource's closed day closes only that resource", async () => {
        await inCentre(db, JIH, (tx) =>
          addException(tx, nth(squash, 2), OpeningExceptionKind.closed_day, '2027-06-09', null),
        )
        const june = await day('2027-06-09', ACT.squash)
        expect(june.get(nth(squash, 2))).toEqual(openDay(nth(squash, 2), []))
        expect(june.get(nth(squash, 3))?.open).toEqual([range('2027-06-09T05:00:00.000Z', '2027-06-09T20:00:00.000Z')])
      })

      it("3: the centre's exception beats the resource's own weekly hours", async () => {
        await inCentre(db, JIH, (tx) => addSchedule(tx, nth(squash, 0), '2027-05-01', everyDay([360, 1380])))
        const holiday = await day('2027-05-08', ACT.squash)
        expect(holiday.get(nth(squash, 0))?.open).toEqual([
          range('2027-05-08T06:00:00.000Z', '2027-05-08T18:00:00.000Z'),
        ])
      })

      it("4: the resource's version in force beats the centre's, until a version that uses the centre's hours", async () => {
        await inCentre(db, JIH, async (tx) => {
          await addSchedule(tx, nth(squash, 0), '2027-05-01', everyDay([360, 1380]))
          await addSchedule(tx, nth(squash, 0), '2027-05-12', {}, true)
        })
        const monday = await day('2027-05-10', ACT.squash)
        expect(monday.get(nth(squash, 0))).toEqual(
          openDay(nth(squash, 0), [range('2027-05-10T04:00:00.000Z', '2027-05-10T21:00:00.000Z')]),
        )
        expect(monday.get(nth(squash, 1))).toEqual(
          openDay(nth(squash, 1), [range('2027-05-10T05:00:00.000Z', '2027-05-10T20:00:00.000Z')]),
        )
        const wednesday = await day('2027-05-12', ACT.squash)
        expect(wednesday.get(nth(squash, 0))?.open).toEqual([
          range('2027-05-12T05:00:00.000Z', '2027-05-12T20:00:00.000Z'),
        ])
        // One window across the change: the version in force on `from`, then the one starting inside the window.
        const window = await availability({ from: '2027-05-10', to: '2027-05-12', resourceId: nth(squash, 0) })
        expect(window.days.map((d) => d.resources.map((r) => r.open))).toEqual([
          [[range('2027-05-10T04:00:00.000Z', '2027-05-10T21:00:00.000Z')]],
          [[range('2027-05-11T04:00:00.000Z', '2027-05-11T21:00:00.000Z')]],
          [[range('2027-05-12T05:00:00.000Z', '2027-05-12T20:00:00.000Z')]],
        ])
      })

      it("5: the centre's version in force on the date; a weekday without hours and a date before any version are closed", async () => {
        const { [7]: _sunday, ...weekdays } = everyDay([540, 1020])
        await inCentre(db, JIH, (tx) => addSchedule(tx, null, '2027-06-01', weekdays))
        const before = await day('2027-05-31', ACT.padel)
        expect(nth([...before.values()], 0).open).toEqual([
          range('2027-05-31T05:00:00.000Z', '2027-05-31T20:00:00.000Z'),
        ])
        const monday = await day('2027-06-07', ACT.padel)
        expect(nth([...monday.values()], 0).open).toEqual([
          range('2027-06-07T07:00:00.000Z', '2027-06-07T15:00:00.000Z'),
        ])
        const sunday = await day('2027-06-06', ACT.padel)
        expect([...sunday.values()].map((resource) => resource.open)).toEqual([[], []])
        const noVersion = await day('2025-12-31', ACT.padel)
        expect([...noVersion.values()].map((resource) => resource.open)).toEqual([[], []])
        // A centre version starting inside the window takes over on its date.
        const padel = await resourcesOf(ACT.padel)
        const window = await availability({ from: '2027-05-31', to: '2027-06-07', resourceId: nth(padel, 0) })
        const nine = (date: string) => [range(`${date}T07:00:00.000Z`, `${date}T15:00:00.000Z`)]
        expect(window.days.map((d) => nth(d.resources, 0).open)).toEqual([
          [range('2027-05-31T05:00:00.000Z', '2027-05-31T20:00:00.000Z')],
          nine('2027-06-01'),
          nine('2027-06-02'),
          nine('2027-06-03'),
          nine('2027-06-04'),
          nine('2027-06-05'),
          [],
          nine('2027-06-07'),
        ])
      })
    })

    describe('closures (RES-7)', () => {
      it('subtracts a closure across midnight from both days, clipped to each day', async () => {
        const closure = await inCentre(db, JIH, (tx) =>
          tx.resourceClosure.create({
            data: {
              centreId: JIH,
              resourceId: nth(squash, 1),
              startsAt: new Date('2027-06-09T19:00:00.000Z'),
              endsAt: new Date('2027-06-10T07:00:00.000Z'),
              reasonKind: ClosureReasonKind.tournament,
              reason: `${TEST_REASON}turnaj`,
            },
          }),
        )
        const body = await availability({ from: '2027-06-09', to: '2027-06-10', resourceId: nth(squash, 1) })
        expect(body.days).toEqual([
          {
            date: '2027-06-09',
            resources: [
              {
                resourceId: nth(squash, 1),
                inSeason: true,
                open: [range('2027-06-09T05:00:00.000Z', '2027-06-09T20:00:00.000Z')],
                closures: [
                  {
                    closureId: closure.id,
                    startsAt: '2027-06-09T19:00:00.000Z',
                    endsAt: '2027-06-09T22:00:00.000Z',
                    reasonKind: 'tournament',
                  },
                ],
                bookable: [range('2027-06-09T05:00:00.000Z', '2027-06-09T19:00:00.000Z')],
              },
            ],
          },
          {
            date: '2027-06-10',
            resources: [
              {
                resourceId: nth(squash, 1),
                inSeason: true,
                open: [range('2027-06-10T05:00:00.000Z', '2027-06-10T20:00:00.000Z')],
                closures: [
                  {
                    closureId: closure.id,
                    startsAt: '2027-06-09T22:00:00.000Z',
                    endsAt: '2027-06-10T07:00:00.000Z',
                    reasonKind: 'tournament',
                  },
                ],
                bookable: [range('2027-06-10T07:00:00.000Z', '2027-06-10T20:00:00.000Z')],
              },
            ],
          },
        ])
      })

      it('splits the open range around a closure inside it', async () => {
        await inCentre(db, JIH, (tx) =>
          tx.resourceClosure.create({
            data: {
              centreId: JIH,
              resourceId: nth(squash, 1),
              startsAt: new Date('2027-06-09T13:00:00.000Z'),
              endsAt: new Date('2027-06-09T16:00:00.000Z'),
              reasonKind: ClosureReasonKind.repair,
              reason: `${TEST_REASON}oprava`,
            },
          }),
        )
        const june = await day('2027-06-09', ACT.squash)
        expect(june.get(nth(squash, 1))?.bookable).toEqual([
          range('2027-06-09T05:00:00.000Z', '2027-06-09T13:00:00.000Z'),
          range('2027-06-09T16:00:00.000Z', '2027-06-09T20:00:00.000Z'),
        ])
      })

      it('ignores a soft-deleted closure and a soft-deleted exception (T1 review)', async () => {
        await inCentre(db, JIH, async (tx) => {
          await tx.resourceClosure.create({
            data: {
              centreId: JIH,
              resourceId: nth(squash, 4),
              startsAt: new Date('2027-06-09T05:00:00.000Z'),
              endsAt: new Date('2027-06-09T20:00:00.000Z'),
              reasonKind: ClosureReasonKind.other,
              reason: `${TEST_REASON}smazáno`,
              deletedAt: new Date(),
            },
          })
          await addException(tx, nth(squash, 5), OpeningExceptionKind.closed_day, '2027-06-09', null, new Date())
          await addException(tx, null, OpeningExceptionKind.closed_day, '2027-06-09', null, new Date())
        })
        const june = await day('2027-06-09', ACT.squash)
        const hours = [range('2027-06-09T05:00:00.000Z', '2027-06-09T20:00:00.000Z')]
        expect(june.get(nth(squash, 4))).toEqual(openDay(nth(squash, 4), hours))
        expect(june.get(nth(squash, 5))).toEqual(openDay(nth(squash, 5), hours))
      })
    })

    it('keeps the real length of the DST days: 25 hours on 2026-10-25, 23 hours on 2027-03-28', async () => {
      await inCentre(db, JIH, async (tx) => {
        await addException(tx, nth(squash, 2), OpeningExceptionKind.changed_hours, '2026-10-25', [0, 1440])
        await addException(tx, nth(squash, 2), OpeningExceptionKind.changed_hours, '2027-03-28', [0, 1440])
      })
      const autumn = await day('2026-10-25', ACT.squash)
      expect(autumn.get(nth(squash, 2))?.open).toEqual([range('2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z')])
      // Sunday 8:00–22:00 after the change to winter time.
      expect(autumn.get(nth(squash, 0))?.open).toEqual([range('2026-10-25T07:00:00.000Z', '2026-10-25T21:00:00.000Z')])
      const spring = await day('2027-03-28', ACT.squash)
      expect(spring.get(nth(squash, 2))?.open).toEqual([range('2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z')])
      expect(spring.get(nth(squash, 0))?.open).toEqual([range('2027-03-28T06:00:00.000Z', '2027-03-28T20:00:00.000Z')])
    })

    describe('audience (RES-4)', () => {
      it('limits customers to [now, today + horizon]; staff see the whole window', async () => {
        expect(todayIn('Europe/Prague')).toBe(TODAY)
        const query = { from: TODAY, to: addDays(TODAY, 30), activityId: ACT.squash }
        const staff = await availability(query)
        const customer = await availability({ ...query, audience: 'customer' })
        expect(customer.days.map((d) => d.date)).toEqual(staff.days.map((d) => d.date))
        // Today (Wednesday 7:00-22:00 CET): staff see the whole day, customers nothing before now (12:00).
        expect(nth(nth(staff.days, 0).resources, 0).bookable).toEqual([
          range('2026-11-04T06:00:00.000Z', '2026-11-04T21:00:00.000Z'),
        ])
        expect(nth(customer.days, 0).resources.map((r) => r.bookable)).toEqual(
          squash.map(() => [range(NOW, '2026-11-04T21:00:00.000Z')]),
        )
        // Day 1 to day 14 (the horizon, 2026-11-18): as for staff.
        expect(customer.days.slice(1, 15)).toEqual(staff.days.slice(1, 15))
        // After the horizon: the hours still show, nothing is bookable.
        for (const [i, d] of customer.days.slice(15).entries()) {
          expect(d.resources.map((r) => r.bookable)).toEqual(squash.map(() => []))
          expect(d.resources.map((r) => r.open)).toEqual(nth(staff.days, 15 + i).resources.map((r) => r.open))
        }
        expect(staff.days.slice(15).some((d) => d.resources.some((r) => r.bookable.length > 0))).toBe(true)
      })

      it("follows the activity's own horizon", async () => {
        await inCentre(db, JIH, (tx) => tx.activity.update({ where: { id: ACT.padel }, data: { horizonDays: 2 } }))
        const customer = await availability({
          from: addDays(TODAY, 2),
          to: addDays(TODAY, 3),
          activityId: ACT.padel,
          audience: 'customer',
        })
        const staff = await availability({ from: addDays(TODAY, 2), to: addDays(TODAY, 3), activityId: ACT.padel })
        expect(nth(customer.days, 0)).toEqual(nth(staff.days, 0))
        expect(nth(customer.days, 1).resources.map((r) => r.bookable)).toEqual([[], []])
      })
    })

    describe('archived items (design §2.7)', () => {
      it('leaves out an archived resource and the resources of an archived activity, but keeps a shared resource', async () => {
        const archivedAt = new Date()
        await inCentre(db, JIH, async (tx) => {
          await tx.resource.update({ where: { id: nth(badminton, 0) }, data: { archivedAt } })
          await tx.activity.update({ where: { id: ACT.nohejbal }, data: { archivedAt } })
        })
        const ids = async (activityId?: string) =>
          (
            await availability({ from: '2027-06-09', to: '2027-06-09', ...(activityId ? { activityId } : {}) })
          ).days.flatMap((d) => d.resources.map((resource) => resource.resourceId))
        expect(await ids(ACT.badminton)).toEqual(badminton.slice(1))
        expect(await ids(ACT.nohejbal)).toEqual([])
        expect(await ids(ACT.tenis)).toContain(CATALOGUE_IDS.resources.hriste)
        const all = await ids()
        // 19 seeded, less the archived Badminton court; Nohejbal's only resource is the shared Hřiště.
        expect(all).toHaveLength(18)
        expect(all).toContain(CATALOGUE_IDS.resources.hriste)
        // With both of its activities archived, Hřiště leaves the resolver too.
        await inCentre(db, JIH, (tx) => tx.activity.update({ where: { id: ACT.tenis }, data: { archivedAt } }))
        expect(await ids()).not.toContain(CATALOGUE_IDS.resources.hriste)
        // … and so do Tenis's four courts.
        expect(await ids()).toHaveLength(13)
      })
    })
  })

  describe('AvailabilityService.publicHolidays (PRC-2)', () => {
    const holidays = (from: string, to: string) =>
      inCentre(db, JIH, (tx) => app.get(AvailabilityService).publicHolidays(tx, from, to))

    it("lists the centre's public holiday dates of the range, not closed days or resource exceptions", async () => {
      await inCentre(db, JIH, async (tx) => {
        await addException(tx, null, OpeningExceptionKind.closed_day, '2026-12-28', null)
        await addException(tx, nth(squash, 0), OpeningExceptionKind.closed_day, '2026-12-29', null)
      })
      expect(await holidays('2026-12-20', '2027-01-02')).toEqual([
        '2026-12-24',
        '2026-12-25',
        '2026-12-26',
        '2027-01-01',
      ])
      expect(await holidays('2026-12-25', '2026-12-25')).toEqual(['2026-12-25'])
      expect(await holidays('2026-12-27', '2026-12-31')).toEqual([])
    })

    it('refuses a window longer than 31 days before building its dates (review: date-range DoS)', async () => {
      await expect(holidays('0100-01-01', '9999-12-31')).rejects.toMatchObject({ code: 'INVALID_TIME_WINDOW' })
      await expect(holidays('2026-12-26', '2026-12-24')).rejects.toMatchObject({ code: 'INVALID_TIME_WINDOW' })
    })

    it('leaves out a soft-deleted holiday', async () => {
      await inCentre(db, JIH, (tx) =>
        tx.openingException.updateMany({
          where: { dateFrom: fromLocalDate('2026-11-17') },
          data: { deletedAt: new Date() },
        }),
      )
      expect(await holidays('2026-11-16', '2026-11-18')).toEqual([])
    })
  })
})
