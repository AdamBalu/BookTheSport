import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, instantAt, todayIn, weekdayOf } from '../../src/catalogue/availability/local-time'
import {
  CLOSURE_IMPACT,
  ClosureImpact,
  ClosureWindow,
  SavedClosure,
} from '../../src/catalogue/closures/closure-impact.port'
import { ResourceClosuresService } from '../../src/catalogue/closures/resource-closures.service'
import { IMPACT_PATH, RESOURCE_CLOSURES_TAG } from '../../src/catalogue/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { HOURS_IDS, hoursAuditEntries, JIH_TZ, resetOpeningHours } from '../utils/opening-hours.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const CLOSURES = `/${RESOURCE_CLOSURES_TAG}`
const IMPACT = `${CLOSURES}/${IMPACT_PATH}`
const BAD_REQUEST = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'The request is invalid.' }
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const HOUR_MS = 3_600_000
const OVERLAP = {
  statusCode: 409,
  code: 'RESOURCE_CLOSURE_OVERLAP',
  message: 'Another closure of this resource already covers part of this time.',
}
const PAST = { statusCode: 409, code: 'RESOURCE_CLOSURE_PAST', message: 'A closure that has ended cannot be changed.' }
const window = (message: string) => ({ statusCode: 400, code: 'INVALID_TIME_WINDOW', message })
/** Only `Date` is faked for the DST case: the timers, ticks and microtasks PGlite and supertest need stay real. */
const REAL_TIMERS = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const

/** The spec's private hook into the pre-check, so the exclusion constraint path can be driven alone. */
interface OverlapCheck {
  overlaps: () => Promise<boolean>
}

/** What the recording `CLOSURE_IMPACT` fake saw; `sameTransaction`: the closure row was written by the port's own transaction. */
type PortCall =
  | { countAffected: ClosureWindow }
  | { countAffectedMany: ClosureWindow[] }
  | { closureSaved: SavedClosure; previous: ClosureWindow | null; sameTransaction: boolean; role: string }
  | { closureRemoved: string; deletedInTransaction: boolean }

/**
 * The RES-7 port as a recording fake (design §6): it answers `count`, throws when told to, and checks through the `tx`
 * it was handed that it runs inside the closure's own write transaction as `bts_app`.
 */
function recordingImpact() {
  const state = { calls: [] as PortCall[], count: 0, fail: null as 'closureSaved' | 'closureRemoved' | null }
  const impact: ClosureImpact = {
    countAffected(_tx, closureWindow) {
      state.calls.push({ countAffected: closureWindow })
      return Promise.resolve(state.count)
    },
    countAffectedMany(_tx, windows) {
      state.calls.push({ countAffectedMany: windows })
      return Promise.resolve(windows.map(() => state.count))
    },
    async closureSaved(tx, closure, previous) {
      const [row] = await tx.$queryRaw<{ xmin: string; txid: string; role: string }[]>`
        SELECT xmin::text AS xmin, (txid_current() % 4294967296)::text AS txid, current_user::text AS role
        FROM catalogue_resource_closure WHERE id = ${closure.closureId}::uuid`
      state.calls.push({
        closureSaved: closure,
        previous,
        sameTransaction: row?.xmin === row?.txid,
        role: row?.role ?? '',
      })
      if (state.fail === 'closureSaved') throw new Error('The port failed.')
      return state.count
    },
    async closureRemoved(tx, closureId) {
      const [row] = await tx.$queryRaw<{ deleted: boolean }[]>`
        SELECT deleted_at IS NOT NULL AS deleted FROM catalogue_resource_closure WHERE id = ${closureId}::uuid`
      state.calls.push({ closureRemoved: closureId, deletedInTransaction: row?.deleted === true })
      if (state.fail === 'closureRemoved') throw new Error('The port failed.')
    },
  }
  return { state, impact }
}

describe('ResourceClosuresController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let today: string
  const port = recordingImpact()
  const day = (n: number) => addDays(today, n)

  beforeAll(async () => {
    app = await createTestApp({ providers: [{ provide: CLOSURE_IMPACT, useValue: port.impact }] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    await resetOpeningHours(db)
    today = todayIn(JIH_TZ)
    Object.assign(port.state, { calls: [], count: 0, fail: null })
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const admin = () => getAuthHeader('test-centre-admin')
  const list = (query = '') =>
    api()
      .get(jih(`${CLOSURES}${query}`))
      .set(getAuthHeader('test-reception'))
  const impact = (query: string) =>
    api()
      .get(jih(`${IMPACT}?${query}`))
      .set(admin())
  const post = (body: object) => api().post(jih(CLOSURES)).set(admin()).send(body)
  const patch = (id: string, body: object) =>
    api()
      .patch(jih(`${CLOSURES}/${id}`))
      .set(admin())
      .send(body)
  const remove = (id: string) =>
    api()
      .delete(jih(`${CLOSURES}/${id}`))
      .set(admin())
  /** Squash Kurt 1 a week from today, 22:00 to 2:00 the next day: across midnight. */
  const body = (overrides: object = {}) => ({
    resourceId: HOURS_IDS.squashKurt1 as string,
    startsOn: day(7),
    startsAtMinute: 1320,
    endsOn: day(8),
    endsAtMinute: 120,
    reasonKind: 'tournament',
    reason: 'Noční turnaj',
    ...overrides,
  })
  type Body = Omit<ReturnType<typeof body>, 'resourceId'> & { resourceId: string }
  const instants = (b: Body) => ({
    startsAt: instantAt(b.startsOn, b.startsAtMinute, JIH_TZ),
    endsAt: instantAt(b.endsOn, b.endsAtMinute, JIH_TZ),
  })
  /** The answer for a body: its local parts back as entered, the instants converted in the centre's zone. */
  const answer = (b: Body, affectedBookingCount = 0) => {
    const { startsAt, endsAt } = instants(b)
    return {
      id: expect.any(String),
      ...b,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      affectedBookingCount,
    }
  }
  const audited = (b: Body) => {
    const { startsAt, endsAt } = instants(b)
    return {
      resourceId: b.resourceId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      reasonKind: b.reasonKind,
      reason: b.reason,
    }
  }
  const audit = (entityId: string, oldValues: object | null, newValues: object | null) => ({
    actorAccountId: adminAccountId,
    actorKind: 'staff',
    entityType: 'ResourceClosure',
    entityId,
    oldValues,
    newValues,
  })
  const createdId = async (overrides: object = {}) =>
    ((await post(body(overrides)).expect(201)).body as { id: string }).id
  const closureRows = () =>
    inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.resourceClosure.findMany({ where: { resourceId: HOURS_IDS.squashKurt1 }, orderBy: { startsAt: 'asc' } }),
    )
  /** A closure that ended an hour ago, written as the owner (no route may create one). */
  const insertEnded = (centreId: string = CENTRE_IDS.jih, resourceId: string = HOURS_IDS.squashKurt1) =>
    inCentre(db, centreId, (tx) =>
      tx.resourceClosure.create({
        data: {
          centreId,
          resourceId,
          startsAt: new Date(Date.now() - 3 * HOUR_MS),
          endsAt: new Date(Date.now() - HOUR_MS),
          reasonKind: 'repair',
          reason: 'Minulost',
        },
      }),
    )
  const skipPreCheck = () =>
    jest
      .spyOn(app.get<ResourceClosuresService, OverlapCheck>(ResourceClosuresService), 'overlaps')
      .mockResolvedValue(false)
  const impactQuery = (b: Body, extra = '') =>
    `resourceId=${b.resourceId}&startsOn=${b.startsOn}&startsAtMinute=${String(b.startsAtMinute)}` +
    `&endsOn=${b.endsOn}&endsAtMinute=${String(b.endsAtMinute)}${extra}`

  describe('security', () => {
    it('lists are reception, the rest centre-admin only: 401, 404 for a customer and a platform admin, 403', async () => {
      const one = jih(`${CLOSURES}/${UNKNOWN_ID}`)
      await expectStaffProtected(app, 'get', jih(CLOSURES), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'get', jih(`${IMPACT}?${impactQuery(body())}`), {
        minRole: StaffRoleEnum.CENTRE_ADMIN,
      })
      await expectStaffProtected(app, 'post', jih(CLOSURES), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'patch', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'delete', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      expect(await hoursAuditEntries(db)).toEqual([])
      expect(port.state.calls).toEqual([])
    })

    it("answers 404 for another centre's closure or resource, in the path, the body and the query (XC-3)", async () => {
      const sever = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: CENTRE_IDS.sever,
            resourceId: HOURS_IDS.severCourt1,
            ...instants(body()),
            reasonKind: 'other',
            reason: 'Sever',
          },
        }),
      )
      const severBody = body({ resourceId: HOURS_IDS.severCourt1 })
      await expectForeignCentre404(app, 'patch', jih(`${CLOSURES}/${sever.id}`), body())
      await expectForeignCentre404(app, 'delete', jih(`${CLOSURES}/${sever.id}`))
      await expectForeignCentre404(app, 'post', jih(CLOSURES), severBody)
      await expectForeignCentre404(app, 'get', jih(`${CLOSURES}?resourceId=${HOURS_IDS.severCourt1}`))
      await expectForeignCentre404(app, 'get', jih(`${IMPACT}?${impactQuery(severBody)}`))
      await expectForeignCentre404(app, 'get', jih(`${IMPACT}?${impactQuery(body(), `&excludeClosureId=${sever.id}`)}`))
      const after = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.resourceClosure.findUniqueOrThrow({ where: { id: sever.id } }),
      )
      expect(after).toEqual(sever)
      expect(await hoursAuditEntries(db)).toEqual([])
      expect(port.state.calls).toEqual([])
    })
  })

  describe('[GET] /resource-closures', () => {
    it('lists the seeded "Oprava podlahy" to reception, next Wednesday 15:00–18:00 at the centre\'s clock', async () => {
      const wednesday = addDays(today, (3 - weekdayOf(today) + 7) % 7 || 7)
      const floor = {
        resourceId: HOURS_IDS.squashKurt4,
        startsOn: wednesday,
        startsAtMinute: 900,
        endsOn: wednesday,
        endsAtMinute: 1080,
        reasonKind: 'repair',
        reason: 'Oprava podlahy',
      }
      port.state.count = 2
      const res = await list().expect(200)
      expect(res.body).toEqual({
        data: [{ ...answer(floor, 2), id: HOURS_IDS.floorClosure }],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 1,
      })
      expect(port.state.calls).toEqual([{ countAffectedMany: [{ resourceId: floor.resourceId, ...instants(floor) }] }])
    })

    it('lists closures ending after `endsAfter` (default now), by start, filtered by resource', async () => {
      const later = await createdId({ startsOn: day(20), endsOn: day(21) })
      const sooner = await createdId()
      await insertEnded()
      const res = await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)
      expect((res.body as { data: { id: string }[] }).data.map((row) => row.id)).toEqual([sooner, later])
      const fromDay15 = instantAt(day(15), 0, JIH_TZ).toISOString()
      const tail = await list(`?resourceId=${HOURS_IDS.squashKurt1}&endsAfter=${fromDay15}`).expect(200)
      expect((tail.body as { data: { id: string }[] }).data.map((row) => row.id)).toEqual([later])
    })

    it('answers 400 for a malformed instant and resourceId and an unknown query property', async () => {
      const res = await list('?endsAfter=tomorrow&resourceId=x&reason=y').expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property reason should not exist',
          'endsAfter must name its offset (Z or ±hh:mm).',
          'endsAfter must be a valid ISO 8601 date string',
          'resourceId must be a UUID',
        ],
      })
    })
  })

  describe('[POST] /resource-closures', () => {
    it('converts local parts across midnight into instants, answers them as entered, audits once (default count 0)', async () => {
      const res = await post(body()).expect(201)
      const id = (res.body as { id: string }).id
      expect(res.body).toEqual(answer(body()))
      const { startsAt, endsAt } = instants(body())
      expect(startsAt.toISOString() < endsAt.toISOString()).toBe(true)
      expect(await closureRows()).toEqual([
        expect.objectContaining({ id, startsAt, endsAt, updatedBy: adminAccountId, deletedAt: null }),
      ])
      expect(await hoursAuditEntries(db)).toEqual([audit(id, null, audited(body()))])
      expect((await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)).body).toMatchObject({
        data: [answer(body())],
      })
    })

    it('stores a closure over the 2026-10-25 DST night as exact instants: 22:00–6:00 local is 9 hours', async () => {
      jest.useFakeTimers({ now: new Date('2026-10-20T08:00:00.000Z'), doNotFake: [...REAL_TIMERS] })
      const dst = body({ startsOn: '2026-10-24', startsAtMinute: 1320, endsOn: '2026-10-25', endsAtMinute: 360 })
      const res = await post(dst).expect(201)
      expect(res.body).toEqual({
        ...answer(dst),
        startsAt: '2026-10-24T20:00:00.000Z',
        endsAt: '2026-10-25T05:00:00.000Z',
      })
      const listed = await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)
      expect(listed.body).toMatchObject({
        data: [{ startsOn: '2026-10-24', startsAtMinute: 1320, endsOn: '2026-10-25', endsAtMinute: 360 }],
      })
    })

    it('an end at 24:00 is the next day 0:00 and lists back as such', async () => {
      const midnight = body({ startsOn: day(7), startsAtMinute: 1200, endsOn: day(7), endsAtMinute: 1440 })
      const res = await post(midnight).expect(201)
      expect(res.body).toEqual({ ...answer(midnight), endsOn: day(8), endsAtMinute: 0 })
      expect((res.body as { endsAt: string }).endsAt).toBe(instantAt(day(8), 0, JIH_TZ).toISOString())
      const listed = await list(`?resourceId=${HOURS_IDS.squashKurt1}`).expect(200)
      expect(listed.body).toMatchObject({ data: [{ endsOn: day(8), endsAtMinute: 0 }] })
    })

    it('stores a closure over the 2026-03-29 spring-forward night as exact instants: 22:00–6:00 local is 7 hours', async () => {
      jest.useFakeTimers({ now: new Date('2026-03-20T08:00:00.000Z'), doNotFake: [...REAL_TIMERS] })
      const dst = body({ startsOn: '2026-03-28', startsAtMinute: 1320, endsOn: '2026-03-29', endsAtMinute: 360 })
      const res = await post(dst).expect(201)
      expect(res.body).toEqual({
        ...answer(dst),
        startsAt: '2026-03-28T21:00:00.000Z',
        endsAt: '2026-03-29T04:00:00.000Z',
      })
    })

    it('answers 400 INVALID_TIME_WINDOW for a start not before the end, more than 366 days, and an end in the past', async () => {
      const cases: [object, string][] = [
        [{ endsOn: day(7), endsAtMinute: 1320 }, 'The closure must end after it starts.'],
        [{ endsOn: day(7), endsAtMinute: 600 }, 'The closure must end after it starts.'],
        [{ endsOn: day(7 + 366), endsAtMinute: 1321 }, 'A closure lasts at most 366 days.'],
        [{ startsOn: day(-3), endsOn: day(-2) }, 'The closure must end in the future.'],
      ]
      for (const [overrides, message] of cases) {
        expect((await post(body(overrides)).expect(400)).body).toEqual(window(message))
      }
      await post(body({ endsOn: day(7 + 366), endsAtMinute: 1320 })).expect(201)
      expect(await hoursAuditEntries(db)).toHaveLength(1)
    })

    it('answers 409 RESOURCE_CLOSURE_OVERLAP against an active closure; touching ends and other courts are fine', async () => {
      await post(body()).expect(201)
      expect((await post(body({ startsOn: day(8), startsAtMinute: 60, endsAtMinute: 180 })).expect(409)).body).toEqual(
        OVERLAP,
      )
      await post(body({ startsOn: day(8), startsAtMinute: 120, endsAtMinute: 240 })).expect(201)
      await post(body({ resourceId: HOURS_IDS.squashKurt2 })).expect(201)
      expect(await hoursAuditEntries(db)).toHaveLength(3)
    })

    it('maps the exclusion constraint (23P01, Prisma P2039) to 409 RESOURCE_CLOSURE_OVERLAP when the pre-check misses', async () => {
      await post(body()).expect(201)
      const spy = skipPreCheck()
      expect((await post(body()).expect(409)).body).toEqual(OVERLAP)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(await closureRows()).toHaveLength(1)
      expect(await hoursAuditEntries(db)).toHaveLength(1)
    })

    it('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived resource', async () => {
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.resource.update({ where: { id: HOURS_IDS.squashKurt1 }, data: { archivedAt: new Date() } }),
      )
      expect((await post(body()).expect(409)).body).toEqual({
        statusCode: 409,
        code: 'CATALOGUE_ITEM_ARCHIVED',
        message: 'An archived resource cannot get a closure.',
      })
    })

    it('answers 400 for an empty body', async () => {
      const res = await post({}).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'reasonKind must be one of the following values: repair, tournament, other',
          'reason must be a string',
          'reason must be longer than or equal to 1 characters',
          'resourceId must be a UUID',
          'startsOn must be a calendar date YYYY-MM-DD.',
          'startsAtMinute must not be greater than 1439',
          'startsAtMinute must not be less than 0',
          'startsAtMinute must be an integer number',
          'endsOn must be a calendar date YYYY-MM-DD.',
          'endsAtMinute must not be greater than 1440',
          'endsAtMinute must not be less than 0',
          'endsAtMinute must be an integer number',
        ],
      })
    })

    it('answers 400 for properties the body may not carry', async () => {
      const extras = { id: UNKNOWN_ID, centreId: CENTRE_IDS.sever, startsAt: '2030-01-01T00:00:00Z', deletedAt: null }
      const res = await post({ ...body(), ...extras, affectedBookingCount: 0 }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property id should not exist',
          'property centreId should not exist',
          'property startsAt should not exist',
          'property deletedAt should not exist',
          'property affectedBookingCount should not exist',
        ],
      })
    })

    it('answers 400 for control characters in the reason, minutes out of range or as strings, a bad date and kind', async () => {
      const res = await post(
        body({
          reason: 'Oprava\u0007',
          startsAtMinute: 1440,
          endsAtMinute: '120',
          endsOn: '2026-02-29',
          reasonKind: 'x',
        }),
      ).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'reasonKind must be one of the following values: repair, tournament, other',
          'reason must not contain control characters.',
          'startsAtMinute must not be greater than 1439',
          'endsOn must be a calendar date YYYY-MM-DD.',
          'endsAtMinute must not be greater than 1440',
          'endsAtMinute must not be less than 0',
          'endsAtMinute must be an integer number',
        ],
      })
      expect(await hoursAuditEntries(db)).toEqual([])
    })
  })

  describe('[PATCH] /resource-closures/:closureId', () => {
    it('replaces the closure, audits only the changed fields; an unchanged body writes and audits nothing', async () => {
      const id = await createdId()
      const moved = body({ startsAtMinute: 1200, reasonKind: 'repair', reason: 'Výměna osvětlení' })
      expect((await patch(id, moved).expect(200)).body).toEqual({ ...answer(moved), id })
      port.state.calls = []
      expect((await patch(id, moved).expect(200)).body).toEqual({ ...answer(moved), id })
      expect(port.state.calls).toEqual([
        { countAffected: { resourceId: HOURS_IDS.squashKurt1, ...instants(moved), excludeClosureId: id } },
      ])
      const before = audited(body())
      const after = audited(moved)
      expect(await hoursAuditEntries(db)).toEqual([
        audit(id, null, before),
        audit(
          id,
          { startsAt: before.startsAt, reasonKind: 'tournament', reason: 'Noční turnaj' },
          { startsAt: after.startsAt, reasonKind: 'repair', reason: 'Výměna osvětlení' },
        ),
      ])
    })

    it('answers 409 RESOURCE_CLOSURE_OVERLAP against another closure, never against itself, on both paths', async () => {
      const first = await createdId()
      const second = await createdId({ startsOn: day(9), endsOn: day(10) })
      await patch(first, body({ startsAtMinute: 1200 })).expect(200)
      const onFirst = body({ startsOn: day(8), startsAtMinute: 0, endsOn: day(10) })
      expect((await patch(second, onFirst).expect(409)).body).toEqual(OVERLAP)
      const spy = skipPreCheck()
      expect((await patch(second, onFirst).expect(409)).body).toEqual(OVERLAP)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(await hoursAuditEntries(db)).toHaveLength(3)
    })

    it('answers 409 RESOURCE_CLOSURE_PAST for a closure that ended, and 404 for a deleted or unknown one', async () => {
      const ended = await insertEnded()
      expect((await patch(ended.id, body()).expect(409)).body).toEqual(PAST)
      expect((await remove(ended.id).expect(409)).body).toEqual(PAST)
      const id = await createdId()
      await remove(id).expect(204)
      await patch(id, body()).expect(404)
      await patch(UNKNOWN_ID, body()).expect(404)
      expect(await hoursAuditEntries(db)).toHaveLength(2)
    })
  })

  describe('canonical ids', () => {
    it('an upper-case path id writes the row id: lower-case in the audit entries and the port calls', async () => {
      const id = await createdId()
      port.state.calls = []
      const moved = body({ startsAtMinute: 1200 })
      await patch(id.toUpperCase(), moved).expect(200)
      await patch(id.toUpperCase(), moved).expect(200)
      await remove(id.toUpperCase()).expect(204)
      expect((await hoursAuditEntries(db)).map((entry) => entry.entityId)).toEqual([id, id, id])
      expect(port.state.calls).toEqual([
        expect.objectContaining({ closureSaved: expect.objectContaining({ closureId: id }) }),
        { countAffected: { resourceId: HOURS_IDS.squashKurt1, ...instants(moved), excludeClosureId: id } },
        { closureRemoved: id, deletedInTransaction: true },
      ])
      const otherId = await createdId()
      port.state.calls = []
      await impact(impactQuery(body(), `&excludeClosureId=${otherId.toUpperCase()}`)).expect(200)
      expect(port.state.calls).toEqual([
        { countAffected: { resourceId: HOURS_IDS.squashKurt1, ...instants(body()), excludeClosureId: otherId } },
      ])
    })

    it('answers 400 for an endsAfter without an offset', async () => {
      const res = await list('?endsAfter=2026-11-01T10:00:00').expect(400)
      expect(res.body).toEqual({ ...BAD_REQUEST, details: ['endsAfter must name its offset (Z or ±hh:mm).'] })
      await list('?endsAfter=2026-11-01T10:00:00%2B01:00').expect(200)
    })
  })

  describe('[DELETE] /resource-closures/:closureId', () => {
    it('soft-deletes: gone from the list, row kept, audited once, and its time free again', async () => {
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
          tx.$queryRaw<{ deleted: boolean }[]>`
          SELECT deleted_at IS NOT NULL AS deleted FROM catalogue_resource_closure WHERE id = ${id}::uuid`,
      )
      expect(row).toEqual([{ deleted: true }])
      await remove(id).expect(404)
      await post(body()).expect(201)
      expect(await hoursAuditEntries(db)).toEqual([
        audit(id, null, audited(body())),
        audit(id, audited(body()), null),
        expect.objectContaining({ oldValues: null, newValues: audited(body()) }),
      ])
    })
  })

  describe('[GET] /resource-closures/impact', () => {
    it("answers the port's count for the converted window; an edit's own closure is passed on, still a total", async () => {
      port.state.count = 3
      expect((await impact(impactQuery(body())).expect(200)).body).toEqual({ affectedBookingCount: 3 })
      const id = await createdId()
      port.state.calls = []
      expect((await impact(impactQuery(body(), `&excludeClosureId=${id}`)).expect(200)).body).toEqual({
        affectedBookingCount: 3,
      })
      expect(port.state.calls).toEqual([
        { countAffected: { resourceId: HOURS_IDS.squashKurt1, ...instants(body()), excludeClosureId: id } },
      ])
      expect(await hoursAuditEntries(db)).toHaveLength(1)
    })

    it('answers 400 for a bad window and malformed parts, and 404 for an unknown resource', async () => {
      const reversed = await impact(impactQuery(body({ endsOn: day(7), endsAtMinute: 60 }))).expect(400)
      expect(reversed.body).toEqual(window('The closure must end after it starts.'))
      const malformed = await impact('resourceId=x&startsOn=2026-02-30&startsAtMinute=a&endsOn=&endsAtMinute=1441')
      expect(malformed.status).toBe(400)
      expect(malformed.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'resourceId must be a UUID',
          'startsOn must be a calendar date YYYY-MM-DD.',
          'startsAtMinute must not be greater than 1439',
          'startsAtMinute must not be less than 0',
          'startsAtMinute must be an integer number',
          'endsOn must be a calendar date YYYY-MM-DD.',
          'endsAtMinute must not be greater than 1440',
        ],
      })
      await impact(impactQuery(body({ resourceId: UNKNOWN_ID }))).expect(404)
    })
  })

  describe('CLOSURE_IMPACT port (RES-7, design §6)', () => {
    it("runs in the closure's own transaction on every write, with the previous window on PATCH, and its count is the answer's", async () => {
      port.state.count = 2
      const created = await post(body()).expect(201)
      const id = (created.body as { id: string }).id
      expect(created.body).toEqual(answer(body(), 2))
      const moved = body({ startsOn: day(9), endsOn: day(10) })
      expect((await patch(id, moved).expect(200)).body).toEqual({ ...answer(moved, 2), id })
      await remove(id).expect(204)
      const saved = (b: Body) => ({
        resourceId: b.resourceId,
        ...instants(b),
        closureId: id,
        reasonKind: b.reasonKind,
        reason: b.reason,
      })
      expect(port.state.calls).toEqual([
        { closureSaved: saved(body()), previous: null, sameTransaction: true, role: 'bts_app' },
        {
          closureSaved: saved(moved),
          previous: { resourceId: HOURS_IDS.squashKurt1, ...instants(body()) },
          sameTransaction: true,
          role: 'bts_app',
        },
        { closureRemoved: id, deletedInTransaction: true },
      ])
    })

    it('a failing port rolls the closure and its audit entry back, on create, edit and delete', async () => {
      const id = await createdId()
      const kept = await closureRows()
      port.state.fail = 'closureSaved'
      await post(body({ startsOn: day(20), endsOn: day(21) })).expect(500)
      await patch(id, body({ reason: 'Jinak' })).expect(500)
      port.state.fail = 'closureRemoved'
      await remove(id).expect(500)
      expect(await closureRows()).toEqual(kept)
      expect(await hoursAuditEntries(db)).toEqual([audit(id, null, audited(body()))])
    })
  })
})
