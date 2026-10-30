import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, todayIn, weekdayOf } from '../../src/catalogue/availability/local-time'
import { OPENING_HOURS_TAG, SCHEDULES_PATH } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { HOURS_IDS, hoursAuditEntries, JIH_TZ, resetOpeningHours } from '../utils/opening-hours.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const SCHEDULES = `/${OPENING_HOURS_TAG}/${SCHEDULES_PATH}`
const BAD_REQUEST = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'The request is invalid.' }
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'

interface Range {
  opensMinute: number
  closesMinute: number
}
interface Day {
  weekday: number
  ranges: Range[]
}

const range = (opensMinute: number, closesMinute: number): Range => ({ opensMinute, closesMinute })
/** Seven days from weekday → range (null = closed). */
const week = (rangeOf: (weekday: number) => Range | null): Day[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const r = rangeOf(weekday)
    return { weekday, ranges: r ? [r] : [] }
  })
/** The seeded centre week (design §9): Po–Pá 7:00–22:00, So–Ne 8:00–22:00. */
const SEEDED_WEEK = week((weekday) => (weekday <= 5 ? range(420, 1320) : range(480, 1320)))
const CLOSED_WEEK = week(() => null)
const SEEDED_CURRENT = {
  id: HOURS_IDS.jihSchedule,
  resourceId: null,
  validFrom: '2026-01-01',
  usesCentreHours: false,
  days: SEEDED_WEEK,
}

describe('OpeningSchedulesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let today: string
  /** The first Monday after today: "change next week's hours". */
  let nextMonday: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    await resetOpeningHours(db)
    today = todayIn(JIH_TZ)
    nextMonday = addDays(today, 8 - weekdayOf(today))
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const get = (query = '', identity: Parameters<typeof getAuthHeader>[0] = 'test-reception') =>
    api()
      .get(jih(`${SCHEDULES}${query}`))
      .set(getAuthHeader(identity))
  const put = (body: object) => api().put(jih(SCHEDULES)).set(getAuthHeader('test-centre-admin')).send(body)
  const remove = (id: string) =>
    api()
      .delete(jih(`${SCHEDULES}/${id}`))
      .set(getAuthHeader('test-centre-admin'))
  const save = (overrides: object = {}) => ({
    resourceId: null,
    validFrom: nextMonday,
    usesCentreHours: false,
    days: SEEDED_WEEK,
    ...overrides,
  })
  const audit = (entityId: string, oldValues: object | null, newValues: object | null) => ({
    actorAccountId: adminAccountId,
    actorKind: 'staff',
    entityType: 'OpeningSchedule',
    entityId,
    oldValues,
    newValues,
  })

  describe('security', () => {
    it('reads are reception, writes centre-admin only: 401, 404 for a customer and a platform admin, 403', async () => {
      await expectStaffProtected(app, 'get', jih(SCHEDULES), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'put', jih(SCHEDULES), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'delete', jih(`${SCHEDULES}/${UNKNOWN_ID}`), {
        minRole: StaffRoleEnum.CENTRE_ADMIN,
      })
      expect(await hoursAuditEntries(db)).toEqual([])
    })

    it("answers 404 for another centre's resource or schedule (XC-3), and for foreign-centre staff", async () => {
      await expectForeignCentre404(app, 'get', jih(`${SCHEDULES}?resourceId=${HOURS_IDS.severCourt1}`))
      await expectForeignCentre404(app, 'put', jih(SCHEDULES), save({ resourceId: HOURS_IDS.severCourt1 }))
      await expectForeignCentre404(app, 'delete', jih(`${SCHEDULES}/${HOURS_IDS.severSchedule}`))
      await get('', 'test-sever-admin').expect(404)
      const severHours = () =>
        inCentre(db, CENTRE_IDS.sever, (tx) => tx.openingSchedule.findMany({ orderBy: { id: 'asc' } }))
      const before = await severHours()
      await expectForeignCentre404(app, 'put', jih(SCHEDULES), save({ resourceId: HOURS_IDS.severCourt1 }))
      expect(await severHours()).toEqual(before)
      expect(await hoursAuditEntries(db)).toEqual([])
    })
  })

  describe('[GET] /opening-hours/schedules', () => {
    it("answers the centre's version in force today to reception: Po–Pá 7–22, So–Ne 8–22, nothing upcoming", async () => {
      const res = await get().expect(200)
      expect(res.body).toEqual({ resourceId: null, current: SEEDED_CURRENT, upcoming: [] })
    })

    it('answers a resource without versions of its own as empty', async () => {
      const res = await get(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)
      expect(res.body).toEqual({ resourceId: HOURS_IDS.squashKurt1, current: null, upcoming: [] })
    })

    it('answers 400 for a malformed resourceId and an unknown query property', async () => {
      const res = await get('?resourceId=kurt-1&centreId=x').expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: ['property centreId should not exist', 'resourceId must be a UUID'],
      })
    })
  })

  describe('[PUT] /opening-hours/schedules', () => {
    it("next week's hours become an upcoming version while today's stays in force; it can be deleted", async () => {
      const sunday = week((weekday) => (weekday <= 5 ? range(420, 1320) : range(480, weekday === 7 ? 1260 : 1320)))
      const res = await put(save({ days: sunday })).expect(200)
      const upcoming = { id: expect.any(String), resourceId: null, validFrom: nextMonday, usesCentreHours: false }
      expect(res.body).toEqual({ resourceId: null, current: SEEDED_CURRENT, upcoming: [{ ...upcoming, days: sunday }] })
      const id = (res.body as { upcoming: { id: string }[] }).upcoming[0]?.id ?? ''
      expect((await get().expect(200)).body).toEqual(res.body)

      await remove(id).expect(204)
      expect((await get().expect(200)).body).toEqual({ resourceId: null, current: SEEDED_CURRENT, upcoming: [] })
      const created = { validFrom: nextMonday, usesCentreHours: false, days: sunday }
      expect(await hoursAuditEntries(db)).toEqual([audit(id, null, created), audit(id, created, null)])
      const rows = await inCentre(db, CENTRE_IDS.jih, (tx) => tx.openingHours.count({ where: { scheduleId: id } }))
      expect(rows).toBe(0)
    })

    it("upserts by date: the same date replaces that version's days (one entry, old days kept), unchanged is no entry", async () => {
      const first = await put(save()).expect(200)
      const id = (first.body as { upcoming: { id: string }[] }).upcoming[0]?.id ?? ''
      await put(save()).expect(200)
      const shorter = week((weekday) => (weekday === 1 ? null : range(480, 1200)))
      const res = await put(save({ days: shorter })).expect(200)
      expect(res.body).toEqual({
        resourceId: null,
        current: SEEDED_CURRENT,
        upcoming: [{ id, resourceId: null, validFrom: nextMonday, usesCentreHours: false, days: shorter }],
      })
      expect(await hoursAuditEntries(db)).toEqual([
        audit(id, null, { validFrom: nextMonday, usesCentreHours: false, days: SEEDED_WEEK }),
        audit(id, { days: SEEDED_WEEK }, { days: shorter }),
      ])
      const actor = await inCentre(db, CENTRE_IDS.jih, (tx) => tx.openingSchedule.findUniqueOrThrow({ where: { id } }))
      expect(actor.updatedBy).toBe(adminAccountId)
    })

    it('a save from today becomes the version in force; it stays editable but cannot be deleted', async () => {
      const res = await put(save({ validFrom: today, days: CLOSED_WEEK })).expect(200)
      const current = { id: expect.any(String), resourceId: null, validFrom: today, usesCentreHours: false }
      expect(res.body).toEqual({ resourceId: null, current: { ...current, days: CLOSED_WEEK }, upcoming: [] })
      const id = (res.body as { current: { id: string } }).current.id
      await put(save({ validFrom: today })).expect(200)

      const deleted = await remove(id).expect(409)
      expect(deleted.body).toEqual({
        statusCode: 409,
        code: 'OPENING_SCHEDULE_PAST',
        message: 'Only an upcoming schedule version can be deleted.',
      })
      expect(await hoursAuditEntries(db)).toHaveLength(2)
    })

    it('past versions are immutable: 409 for a date before today and for deleting the seeded version', async () => {
      for (const validFrom of [addDays(today, -1), '2026-01-01']) {
        const res = await put(save({ validFrom })).expect(409)
        expect(res.body).toEqual({
          statusCode: 409,
          code: 'OPENING_SCHEDULE_PAST',
          message: 'A schedule version from before today cannot be changed; save it from today or later.',
        })
      }
      await remove(HOURS_IDS.jihSchedule).expect(409)
      expect((await get().expect(200)).body).toEqual({ resourceId: null, current: SEEDED_CURRENT, upcoming: [] })
      expect(await hoursAuditEntries(db)).toEqual([])
    })

    it("a resource version may follow the centre's hours, with no ranges of its own", async () => {
      const body = save({
        resourceId: HOURS_IDS.squashKurt1,
        validFrom: today,
        usesCentreHours: true,
        days: CLOSED_WEEK,
      })
      const res = await put(body).expect(200)
      expect(res.body).toEqual({
        resourceId: HOURS_IDS.squashKurt1,
        current: { id: expect.any(String), ...body },
        upcoming: [],
      })
      // The centre's own versions are untouched.
      expect((await get().expect(200)).body).toEqual({ resourceId: null, current: SEEDED_CURRENT, upcoming: [] })
    })

    it.each([
      [
        'the centre following its own hours',
        { usesCentreHours: true, days: CLOSED_WEEK },
        "The centre's own hours cannot follow the centre's hours.",
      ],
      [
        "a resource following the centre's hours with ranges",
        { resourceId: HOURS_IDS.squashKurt1, usesCentreHours: true },
        "A version that follows the centre's hours has no ranges of its own.",
      ],
      [
        'a range that does not open before it closes',
        { days: week((weekday) => (weekday === 3 ? range(600, 600) : null)) },
        'Every range must open before it closes.',
      ],
    ])('answers 400 OPENING_HOURS_INVALID for %s', async (_case, overrides, message) => {
      const res = await put(save(overrides)).expect(400)
      expect(res.body).toEqual({ statusCode: 400, code: 'OPENING_HOURS_INVALID', message })
      expect(await hoursAuditEntries(db)).toEqual([])
    })

    it('answers 400 for an empty body', async () => {
      const res = await put({}).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'resourceId must be a UUID',
          'validFrom must be a calendar date YYYY-MM-DD.',
          'usesCentreHours must be a boolean value',
          "All days's elements must be unique",
          'days must contain no more than 7 elements',
          'days must contain at least 7 elements',
          'days must be an array',
        ],
      })
    })

    it('answers 400 for properties the body may not carry', async () => {
      const res = await put({ ...save(), id: UNKNOWN_ID, centreId: CENTRE_IDS.sever, deletedAt: null }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property id should not exist',
          'property centreId should not exist',
          'property deletedAt should not exist',
        ],
      })
    })

    it('answers 400 for a non-calendar date, a short week and a repeated weekday', async () => {
      const days = [...SEEDED_WEEK.slice(0, 5), { weekday: 5, ranges: [] }]
      const res = await put(save({ validFrom: '2026-02-30', days })).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'validFrom must be a calendar date YYYY-MM-DD.',
          "All days's elements must be unique",
          'days must contain at least 7 elements',
        ],
      })
    })

    it('answers 400 for two ranges a day, out-of-range weekdays and minutes, and non-integer minutes', async () => {
      const days = [
        { weekday: 1, ranges: [range(0, 600), range(700, 800)] },
        { weekday: 1, ranges: [range(-1, 1441)] },
        { weekday: 8, ranges: [range(60.5, 120)] },
      ]
      const res = await put(save({ days })).expect(400)
      // Nest reports the nested errors only while any day is invalid (the array's own constraints follow once fixed).
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'days.0.ranges must contain no more than 1 elements',
          'days.1.ranges.0.opensMinute must not be less than 0',
          'days.1.ranges.0.closesMinute must not be greater than 1440',
          'days.2.weekday must not be greater than 7',
          'days.2.ranges.0.opensMinute must be an integer number',
        ],
      })
    })
  })

  describe('[DELETE] /opening-hours/schedules/:scheduleId', () => {
    it('an upper-case path id deletes the version and audits its row id, lower-case', async () => {
      const res = await put(save()).expect(200)
      const id = (res.body as { upcoming: { id: string }[] }).upcoming[0]?.id ?? ''
      await remove(id.toUpperCase()).expect(204)
      expect((await hoursAuditEntries(db)).map((entry) => entry.entityId)).toEqual([id, id])
    })

    it('answers 404 for an unknown id and 400 for a malformed one', async () => {
      await remove(UNKNOWN_ID).expect(404)
      const res = await remove('not-a-uuid').expect(400)
      expect(res.body).toEqual({ ...BAD_REQUEST, message: 'Validation failed (uuid is expected)' })
    })
  })
})
