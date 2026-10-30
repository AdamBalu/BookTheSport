import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { EXCEPTIONS_PATH, OPENING_HOURS_TAG } from '../../src/catalogue/config'
import { OpeningExceptionsService } from '../../src/catalogue/opening-hours/opening-exceptions.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { HOURS_IDS, hoursAuditEntries, JIH_TZ, resetOpeningHours } from '../utils/opening-hours.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const EXCEPTIONS = `/${OPENING_HOURS_TAG}/${EXCEPTIONS_PATH}`
const BAD_REQUEST = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'The request is invalid.' }
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const OVERLAP = {
  statusCode: 409,
  code: 'OPENING_EXCEPTION_OVERLAP',
  message: 'Another exception of the same scope already covers some of these dates.',
}
const PAST = {
  statusCode: 409,
  code: 'OPENING_EXCEPTION_PAST',
  message: 'An exception that ended before today cannot be changed.',
}
/** The seeded centre holidays (design §9), as listed from 2026-11-01. */
const holiday = (n: number, dateFrom: string, dateTo: string, reason: string, closed = false) => ({
  id: `ca7a0000-0000-4000-8000-00000005000${String(n)}`,
  resourceId: null,
  kind: 'public_holiday',
  dateFrom,
  dateTo,
  range: closed ? null : { opensMinute: 480, closesMinute: 1200 },
  reason,
})
const SEEDED_FIRST = [
  holiday(1, '2026-11-17', '2026-11-17', 'Státní svátek'),
  holiday(2, '2026-12-24', '2026-12-26', 'Vánoce'),
  holiday(3, '2027-01-01', '2027-01-01', 'Nový rok', true),
]

/** The spec's private hook into the pre-check, so the exclusion constraint path can be driven alone. */
interface OverlapCheck {
  overlaps: () => Promise<boolean>
}

describe('OpeningExceptionsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let today: string
  const day = (n: number) => addDays(today, n)

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    await resetOpeningHours(db)
    today = todayIn(JIH_TZ)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const admin = () => getAuthHeader('test-centre-admin')
  const list = (query = '') =>
    api()
      .get(jih(`${EXCEPTIONS}${query}`))
      .set(getAuthHeader('test-reception'))
  const post = (body: object) => api().post(jih(EXCEPTIONS)).set(admin()).send(body)
  const patch = (id: string, body: object) =>
    api()
      .patch(jih(`${EXCEPTIONS}/${id}`))
      .set(admin())
      .send(body)
  const remove = (id: string) =>
    api()
      .delete(jih(`${EXCEPTIONS}/${id}`))
      .set(admin())
  /** A closed day of Squash Kurt 1 ten days from today. */
  const body = (overrides: object = {}) => ({
    resourceId: HOURS_IDS.squashKurt1,
    kind: 'closed_day',
    dateFrom: day(10),
    dateTo: day(11),
    range: null,
    reason: 'Turnaj',
    ...overrides,
  })
  const audit = (entityId: string, oldValues: object | null, newValues: object | null) => ({
    actorAccountId: adminAccountId,
    actorKind: 'staff',
    entityType: 'OpeningException',
    entityId,
    oldValues,
    newValues,
  })
  const audited = (overrides: object = {}) => ({
    resourceId: HOURS_IDS.squashKurt1,
    kind: 'closed_day',
    dateFrom: day(10),
    dateTo: day(11),
    opensMinute: null,
    closesMinute: null,
    reason: 'Turnaj',
    ...overrides,
  })
  const createdId = async (overrides: object = {}) =>
    ((await post(body(overrides)).expect(201)).body as { id: string }).id
  /** An exception that ended two days ago, written as the owner (no route may create one). */
  const insertPast = (centreId: string = CENTRE_IDS.jih, resourceId: string | null = HOURS_IDS.squashKurt1) =>
    inCentre(db, centreId, (tx) =>
      tx.openingException.create({
        data: {
          centreId,
          resourceId,
          kind: 'closed_day',
          dateFrom: fromLocalDate(day(-3)),
          dateTo: fromLocalDate(day(-2)),
          reason: 'Minulost',
        },
      }),
    )
  const skipPreCheck = () =>
    jest
      .spyOn(app.get<OpeningExceptionsService, OverlapCheck>(OpeningExceptionsService), 'overlaps')
      .mockResolvedValue(false)

  describe('security', () => {
    it('reads are reception, writes centre-admin only: 401, 404 for a customer and a platform admin, 403', async () => {
      const one = jih(`${EXCEPTIONS}/${UNKNOWN_ID}`)
      await expectStaffProtected(app, 'get', jih(EXCEPTIONS), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', jih(EXCEPTIONS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'patch', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'delete', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      expect(await hoursAuditEntries(db)).toEqual([])
    })

    it("answers 404 for another centre's exception or resource, in the path, the body and the query (XC-3)", async () => {
      const sever = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.openingException.create({
          data: {
            centreId: CENTRE_IDS.sever,
            kind: 'closed_day',
            dateFrom: fromLocalDate(day(20)),
            dateTo: fromLocalDate(day(20)),
            reason: 'Sever',
          },
        }),
      )
      await expectForeignCentre404(app, 'patch', jih(`${EXCEPTIONS}/${sever.id}`), body())
      await expectForeignCentre404(app, 'delete', jih(`${EXCEPTIONS}/${sever.id}`))
      await expectForeignCentre404(app, 'post', jih(EXCEPTIONS), body({ resourceId: HOURS_IDS.severCourt1 }))
      await expectForeignCentre404(app, 'get', jih(`${EXCEPTIONS}?resourceId=${HOURS_IDS.severCourt1}`))
      const after = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.openingException.findUniqueOrThrow({ where: { id: sever.id } }),
      )
      expect(after).toEqual(sever)
      expect(await hoursAuditEntries(db)).toEqual([])
    })
  })

  describe('[GET] /opening-hours/exceptions', () => {
    it('lists the seeded holidays to reception by dateFrom, the closed New Year included', async () => {
      const res = await list('?endsOnOrAfter=2026-11-01&pageSize=3').expect(200)
      expect(res.body).toEqual({ data: SEEDED_FIRST, pageSize: 3, pageNumber: 0, pageCount: 5, total: 13 })
    })

    it('defaults to exceptions ending today or later, and filters by resource', async () => {
      const resourceOne = await createdId()
      await insertPast()
      const all = (await list('?pageSize=1000').expect(200)).body as { data: { id: string; dateTo: string }[] }
      expect(all.data.every((row) => row.dateTo >= today)).toBe(true)
      expect(all.data.map((row) => row.id)).toContain(resourceOne)
      const one = await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)
      expect(one.body).toEqual({
        data: [{ id: resourceOne, ...body() }],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 1,
      })
    })

    it('answers 400 for a malformed date and resourceId and an unknown query property', async () => {
      const res = await list('?endsOnOrAfter=2026-13-01&resourceId=x&kind=closed_day').expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property kind should not exist',
          'endsOnOrAfter must be a calendar date YYYY-MM-DD.',
          'resourceId must be a UUID',
        ],
      })
    })
  })

  describe('[POST] /opening-hours/exceptions', () => {
    it('creates a closed day of one resource, with one audit entry', async () => {
      const res = await post(body()).expect(201)
      const id = (res.body as { id: string }).id
      expect(res.body).toEqual({ id: expect.any(String), ...body() })
      expect(await hoursAuditEntries(db)).toEqual([audit(id, null, audited())])
      const row = await inCentre(db, CENTRE_IDS.jih, (tx) => tx.openingException.findUniqueOrThrow({ where: { id } }))
      expect(row).toMatchObject({ updatedBy: adminAccountId, deletedAt: null })
    })

    it('creates changed hours of the centre and a closed public holiday, folding the reason onto one line', async () => {
      const changed = body({ resourceId: null, kind: 'changed_hours', range: { opensMinute: 600, closesMinute: 900 } })
      expect((await post({ ...changed, reason: '  Zkrácená\n otevírací doba ' }).expect(201)).body).toEqual({
        id: expect.any(String),
        ...changed,
        reason: 'Zkrácená otevírací doba',
      })
      const holiday = body({ resourceId: null, kind: 'public_holiday', dateFrom: day(30), dateTo: day(30) })
      expect((await post(holiday).expect(201)).body).toEqual({ id: expect.any(String), ...holiday })
      // A public holiday with shortened hours, like the seeded 8–20 ones.
      const shortened = {
        ...holiday,
        dateFrom: day(31),
        dateTo: day(31),
        range: { opensMinute: 480, closesMinute: 1200 },
      }
      expect((await post(shortened).expect(201)).body).toEqual({ id: expect.any(String), ...shortened })
    })

    it.each([
      ['a closed day with hours', { range: { opensMinute: 600, closesMinute: 900 } }, 'A closed day has no hours.'],
      ['changed hours without a range', { kind: 'changed_hours' }, 'Changed hours need a range.'],
      ['a public holiday of one resource', { kind: 'public_holiday' }, 'A public holiday applies to the whole centre.'],
      [
        'a range that does not open before it closes',
        { kind: 'changed_hours', range: { opensMinute: 900, closesMinute: 600 } },
        'The changed hours must open before they close.',
      ],
    ])('answers 400 OPENING_HOURS_INVALID for %s', async (_case, overrides, message) => {
      const res = await post(body(overrides)).expect(400)
      expect(res.body).toEqual({ statusCode: 400, code: 'OPENING_HOURS_INVALID', message })
      expect(await hoursAuditEntries(db)).toEqual([])
    })

    it('answers 400 INVALID_TIME_WINDOW for an end before the start and for more than 366 days', async () => {
      const reversed = await post(body({ dateFrom: day(11), dateTo: day(10) })).expect(400)
      expect(reversed.body).toEqual({
        statusCode: 400,
        code: 'INVALID_TIME_WINDOW',
        message: 'The exception must not end before it starts.',
      })
      await post(body({ dateTo: day(10 + 366) })).expect(201)
      const long = await post(body({ dateFrom: day(400), dateTo: day(400 + 367) })).expect(400)
      expect(long.body).toEqual({
        statusCode: 400,
        code: 'INVALID_TIME_WINDOW',
        message: 'An exception spans at most 366 days.',
      })
    })

    it('answers 409 OPENING_EXCEPTION_PAST for an exception ending before today; one ending today is allowed', async () => {
      const res = await post(body({ dateFrom: day(-2), dateTo: day(-1) })).expect(409)
      expect(res.body).toEqual({ ...PAST, message: 'An exception cannot end before today.' })
      await post(body({ dateFrom: day(-2), dateTo: today })).expect(201)
    })

    it('answers 409 OPENING_EXCEPTION_OVERLAP within one scope; another scope may share the dates', async () => {
      await post(body()).expect(201)
      expect((await post(body({ dateFrom: day(11), dateTo: day(12) })).expect(409)).body).toEqual(OVERLAP)
      await post(body({ resourceId: HOURS_IDS.squashKurt2 })).expect(201)
      await post(body({ resourceId: null })).expect(201)
      expect((await post(body({ resourceId: null, dateFrom: day(9), dateTo: day(10) })).expect(409)).body).toEqual(
        OVERLAP,
      )
      expect(await hoursAuditEntries(db)).toHaveLength(3)
    })

    it('maps the exclusion constraint (23P01, Prisma P2039) to 409 OPENING_EXCEPTION_OVERLAP when the pre-check misses', async () => {
      await post(body()).expect(201)
      const spy = skipPreCheck()
      expect((await post(body()).expect(409)).body).toEqual(OVERLAP)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(
        await inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.openingException.count({ where: { resourceId: HOURS_IDS.squashKurt1 } }),
        ),
      ).toBe(1)
      expect(await hoursAuditEntries(db)).toHaveLength(1)
    })

    it('answers 400 for an empty body', async () => {
      const res = await post({}).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'resourceId must be a UUID',
          'kind must be one of the following values: public_holiday, closed_day, changed_hours',
          'dateFrom must be a calendar date YYYY-MM-DD.',
          'dateTo must be a calendar date YYYY-MM-DD.',
          'range must be an object',
          'reason must be a string',
          'reason must be longer than or equal to 1 characters',
        ],
      })
    })

    it('answers 400 for properties the body may not carry', async () => {
      const res = await post({ ...body(), id: UNKNOWN_ID, centreId: CENTRE_IDS.sever, deletedAt: null }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property id should not exist',
          'property centreId should not exist',
          'property deletedAt should not exist',
        ],
      })
    })

    it('answers 400 for control characters, an empty or too long reason, a bad kind, date and range', async () => {
      const bad = await post(
        body({ kind: 'resource_closure', dateFrom: '2026-02-29', range: { opensMinute: 1440, closesMinute: 0 } }),
      ).expect(400)
      expect(bad.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'kind must be one of the following values: public_holiday, closed_day, changed_hours',
          'dateFrom must be a calendar date YYYY-MM-DD.',
          'range.opensMinute must not be greater than 1439',
          'range.closesMinute must not be less than 1',
        ],
      })
      const reasons = {
        'Tur\u0000naj': 'reason must not contain control characters.',
        '  \t ': 'reason must be longer than or equal to 1 characters',
        ['x'.repeat(81)]: 'reason must be shorter than or equal to 80 characters',
      }
      for (const [reason, message] of Object.entries(reasons)) {
        const res = await post(body({ reason })).expect(400)
        expect(res.body).toEqual({ ...BAD_REQUEST, details: [message] })
      }
      expect(await hoursAuditEntries(db)).toEqual([])
    })
  })

  describe('[PATCH] /opening-hours/exceptions/:exceptionId', () => {
    it('replaces the exception and audits only the changed fields; an unchanged body audits nothing', async () => {
      const id = await createdId()
      const changed = body({ kind: 'changed_hours', range: { opensMinute: 480, closesMinute: 720 }, dateTo: day(12) })
      expect((await patch(id, changed).expect(200)).body).toEqual({ id, ...changed })
      expect((await patch(id, changed).expect(200)).body).toEqual({ id, ...changed })
      expect(await hoursAuditEntries(db)).toEqual([
        audit(id, null, audited()),
        audit(
          id,
          { kind: 'closed_day', dateTo: day(11), opensMinute: null, closesMinute: null },
          { kind: 'changed_hours', dateTo: day(12), opensMinute: 480, closesMinute: 720 },
        ),
      ])
    })

    it('answers 409 OPENING_EXCEPTION_OVERLAP against another exception, never against itself', async () => {
      const first = await createdId()
      const second = await createdId({ dateFrom: day(20), dateTo: day(21) })
      await patch(first, body({ dateTo: day(12) })).expect(200)
      expect((await patch(second, body({ dateFrom: day(12), dateTo: day(21) })).expect(409)).body).toEqual(OVERLAP)
      const spy = skipPreCheck()
      expect((await patch(second, body({ dateFrom: day(12), dateTo: day(21) })).expect(409)).body).toEqual(OVERLAP)
      expect(spy).toHaveBeenCalledTimes(1)
    })

    it('answers 409 OPENING_EXCEPTION_PAST for an exception that ended, and 404 for a deleted or unknown one', async () => {
      const past = await insertPast()
      expect((await patch(past.id, body()).expect(409)).body).toEqual(PAST)
      expect((await remove(past.id).expect(409)).body).toEqual(PAST)
      const id = await createdId()
      await remove(id).expect(204)
      await patch(id, body()).expect(404)
      await patch(UNKNOWN_ID, body()).expect(404)
      expect(await hoursAuditEntries(db)).toHaveLength(2)
    })
  })

  describe('canonical ids', () => {
    it('an upper-case path id writes the row id: lower-case in the audit entries', async () => {
      const id = await createdId()
      await patch(id.toUpperCase(), body({ dateTo: day(12) })).expect(200)
      await remove(id.toUpperCase()).expect(204)
      expect((await hoursAuditEntries(db)).map((entry) => entry.entityId)).toEqual([id, id, id])
    })

    it('answers 400 for a date outside 2000–2100', async () => {
      const res = await post(body({ dateTo: '2101-01-01' })).expect(400)
      expect(res.body).toEqual({ ...BAD_REQUEST, details: ['dateTo must be a calendar date YYYY-MM-DD.'] })
    })
  })

  describe('[DELETE] /opening-hours/exceptions/:exceptionId', () => {
    it('soft-deletes: gone from the list, row kept, audited once, and its dates free again', async () => {
      const id = await createdId()
      await remove(id).expect(204)
      expect((await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)).body).toMatchObject({
        data: [],
        total: 0,
      })
      const row = await inCentre(
        db,
        CENTRE_IDS.jih,
        (tx) =>
          tx.$queryRaw<
            { deleted: boolean }[]
          >`SELECT deleted_at IS NOT NULL AS deleted FROM catalogue_opening_exception WHERE id = ${id}::uuid`,
      )
      expect(row).toEqual([{ deleted: true }])
      await remove(id).expect(404)
      await post(body()).expect(201)
      expect(await hoursAuditEntries(db)).toEqual([
        audit(id, null, audited()),
        audit(id, audited(), null),
        expect.objectContaining({ oldValues: null, newValues: audited() }),
      ])
    })
  })
})
