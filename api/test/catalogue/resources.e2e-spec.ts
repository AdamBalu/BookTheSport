import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ACTIVITIES_PATH, ARCHIVE_PATH, CATALOGUE_TAG, RESOURCES_PATH, RESTORE_PATH } from '../../src/catalogue/config'
import {
  catalogueSpec,
  FOREIGN_FIELD_ERRORS,
  FOREIGN_FIELD_VALUES,
  invalid,
  RECORD_NOT_FOUND,
  UNKNOWN_ID,
} from '../utils/catalogue-items.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const ACT = CATALOGUE_IDS.activities
const RES = CATALOGUE_IDS.resources
const RESOURCES = `/${CATALOGUE_TAG}/${RESOURCES_PATH}`
const resource = (id: string) => `${RESOURCES}/${id}`
const archiveOf = (id: string) => `${resource(id)}/${ARCHIVE_PATH}`
const restoreOf = (id: string) => `${resource(id)}/${RESTORE_PATH}`
const activity = (id: string) => `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}/${id}`
const jih = (path: string) => centreUrl('jih', path)
/** The seed's resource ids (prisma/seed/catalogue.seed.ts): `courts(first, …)` numbers them from 1. */
const seededId = (n: number) => `ca7a0000-0000-4000-8000-00000002${String(n).padStart(4, '0')}`

const NAME_TAKEN = {
  statusCode: 409,
  code: 'RESOURCE_NAME_TAKEN',
  message: 'Another resource of the same activity already has this name.',
}
const ARCHIVED_ACTIVITY = {
  statusCode: 409,
  code: 'CATALOGUE_ITEM_ARCHIVED',
  message: 'An archived activity gets no new resources.',
}
const INVALID_SEASON = {
  statusCode: 400,
  code: 'INVALID_SEASON',
  message: 'The season must start and end on two different calendar days.',
}
const RESOURCE_LIMIT_REACHED = {
  statusCode: 409,
  code: 'CATALOGUE_LIMIT_REACHED',
  message: 'The centre already has the maximum number of resources.',
}
const ACTIVITY_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The activity was not found.' }

/** A seeded jih resource as the api answers it. */
const seeded = (n: number, name: string, activityIds: string[], attributes: Record<string, unknown>) => ({
  id: seededId(n),
  name,
  sortOrder: n - 1,
  activityIds,
  surface: null as string | null,
  surfaceName: null as string | null,
  indoor: true,
  floodlights: false,
  season: null as { startMmdd: number; endMmdd: number } | null,
  archivedAt: null as string | null,
  ...attributes,
})

const OUTDOOR_CLAY = { surface: 'clay', indoor: false, floodlights: true }
const TENIS_1 = seeded(13, 'Kurt 1', [ACT.tenis], OUTDOOR_CLAY)
const TENIS_2 = seeded(14, 'Kurt 2', [ACT.tenis], OUTDOOR_CLAY)
const TENIS_3 = seeded(15, 'Kurt 3', [ACT.tenis], { surface: 'carpet' })
const TENIS_4 = seeded(16, 'Kurt 4', [ACT.tenis], { surface: 'concrete' })
const HRISTE = seeded(19, 'Kurt 5', [ACT.tenis, ACT.nohejbal], { surface: 'concrete', indoor: false })
const SQUASH_KURT_1 = seeded(1, 'Kurt 1', [ACT.squash], { surface: 'wood' })

const newCourt = {
  name: 'Kurt 7',
  activityIds: [ACT.squash],
  surface: 'wood',
  indoor: true,
  floodlights: false,
  season: null,
}

const page = (data: object[], total = data.length) => ({ data, pageSize: 100, pageNumber: 0, pageCount: 1, total })

describe('ResourcesController', () => {
  const { ctx, call, auditEntries } = catalogueSpec()

  const create = (body: object) => call('post', RESOURCES, { body })
  const patch = (id: string, body: object) => call('patch', resource(id), { body })
  /** `count` plain non-archived resources beside the seeded ones. */
  const fillResources = (count: number) =>
    inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
      tx.resource.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          centreId: CENTRE_IDS.jih,
          name: `Plocha ${String(i)}`,
          sortOrder: 100 + i,
          indoor: true,
        })),
      }),
    )

  describe('[GET] /catalogue/resources', () => {
    it('is reception-readable, and another centre’s staff get the unknown-route 404', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(RESOURCES), { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await call('get', RESOURCES, { identity: 'test-sever-admin' }).expect(404)
      expect(foreign.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
    })

    it('lists the centre’s 19 resources in order, or one activity’s (RES-1: Kurt 5 serves two)', async () => {
      const all = await call('get', RESOURCES, { identity: 'test-reception' }).expect(200)
      expect(all.body.total).toBe(19)
      expect(all.body.data[0]).toEqual(SQUASH_KURT_1)
      expect(all.body.data.map((row: { sortOrder: number }) => row.sortOrder)).toEqual([...Array(19).keys()])

      const tenis = await call('get', `${RESOURCES}?activityId=${ACT.tenis}`, { identity: 'test-reception' }).expect(
        200,
      )
      expect(tenis.body).toEqual(page([TENIS_1, TENIS_2, TENIS_3, TENIS_4, HRISTE]))
      const beach = await call('get', `${RESOURCES}?activityId=${ACT.beach}`, { identity: 'test-reception' })
      expect(beach.body.data[0]).toEqual(
        seeded(17, 'Kurt 1', [ACT.beach], {
          surface: 'sand',
          indoor: false,
          season: { startMmdd: 501, endMmdd: 930 },
        }),
      )
    })

    it('hides archived resources unless includeArchived=true', async () => {
      const archived = await call('post', archiveOf(seededId(15))).expect(200)
      const active = await call('get', `${RESOURCES}?activityId=${ACT.tenis}`).expect(200)
      expect(active.body).toEqual(page([TENIS_1, TENIS_2, TENIS_4, HRISTE]))
      const all = await call('get', `${RESOURCES}?activityId=${ACT.tenis}&includeArchived=true`).expect(200)
      expect(all.body).toEqual(
        page([TENIS_1, TENIS_2, { ...TENIS_3, archivedAt: archived.body.archivedAt }, TENIS_4, HRISTE]),
      )
    })

    it('answers 404 for another centre’s activityId (XC-3) and 400 for a malformed one', async () => {
      await expectForeignCentre404(ctx.app, 'get', jih(`${RESOURCES}?activityId=${ACT.severTennis}`))
      const unknown = await call('get', `${RESOURCES}?activityId=${UNKNOWN_ID}`).expect(404)
      expect(unknown.body).toEqual(ACTIVITY_NOT_FOUND)
      const bad = await call('get', `${RESOURCES}?activityId=tenis`).expect(400)
      expect(bad.body).toEqual(invalid(['activityId must be a UUID']))
    })
  })

  describe('[GET] /catalogue/resources/:resourceId', () => {
    it('is reception-readable; another centre’s id or an unknown one answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(resource(RES.hriste)), { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(ctx.app, 'get', jih(resource(RES.severCourt1)))
      const unknown = await call('get', resource(UNKNOWN_ID)).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
    })

    it('answers one resource with its activities', async () => {
      const res = await call('get', resource(RES.hriste), { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(HRISTE)
    })
  })

  describe('[POST] /catalogue/resources', () => {
    it('is centre-admin only; another centre’s activity id in the body answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'post', jih(RESOURCES), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'post', jih(RESOURCES), {
        ...newCourt,
        activityIds: [ACT.squash, ACT.severTennis],
      })
      const unknown = await create({ ...newCourt, activityIds: [UNKNOWN_ID] }).expect(404)
      expect(unknown.body).toEqual(ACTIVITY_NOT_FOUND)
    })

    it('creates the resource last, links its activities and audits it', async () => {
      const res = await create({
        ...newCourt,
        name: ' Bublina ',
        activityIds: [ACT.tenis, ACT.badminton],
        surface: null,
        floodlights: true,
        season: { startMmdd: 1001, endMmdd: 430 },
      }).expect(201)
      const activityIds = [ACT.badminton, ACT.tenis]
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Bublina',
        sortOrder: 19,
        activityIds,
        surface: null,
        surfaceName: null,
        indoor: true,
        floodlights: true,
        season: { startMmdd: 1001, endMmdd: 430 },
        archivedAt: null,
      })
      const row = await inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
        tx.resource.findUniqueOrThrow({ where: { id: res.body.id as string } }),
      )
      expect(row.updatedBy).toBe(ctx.adminAccountId)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'Resource',
          entityId: res.body.id,
          oldValues: null,
          newValues: {
            name: 'Bublina',
            sortOrder: 19,
            activityIds,
            surface: null,
            surfaceName: null,
            indoor: true,
            floodlights: true,
            seasonStartMmdd: 1001,
            seasonEndMmdd: 430,
          },
        },
      ])
      const tenis = await call('get', activity(ACT.tenis)).expect(200)
      expect(tenis.body).toMatchObject({ resourceCount: 6, surfaces: ['clay', 'carpet', 'concrete'], season: null })
    })

    it('keeps one name per activity: Squash "Kurt 4" and Tenis "Kurt 4" coexist, a second Squash "kurt 4" is 409', async () => {
      const squash = await create({ ...newCourt, name: 'kurt 4' }).expect(409)
      expect(squash.body).toEqual(NAME_TAKEN)
      const shared = await create({ ...newCourt, name: 'KURT 4', activityIds: [ACT.nohejbal, ACT.squash] }).expect(409)
      expect(shared.body).toEqual(NAME_TAKEN)
      expect(await auditEntries()).toEqual([])

      await create({ ...newCourt, name: 'Kurt 4', activityIds: [ACT.nohejbal] }).expect(201)
      await create({ ...newCourt, name: 'Kurt 5', activityIds: [ACT.padel] }).expect(201)

      await call('post', archiveOf(RES.squashKurt4)).expect(200)
      await create({ ...newCourt, name: 'Kurt 4' }).expect(201)
    })

    it('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived activity', async () => {
      await call('post', `${activity(ACT.padel)}/${ARCHIVE_PATH}`).expect(200)
      const res = await create({ ...newCourt, activityIds: [ACT.squash, ACT.padel] }).expect(409)
      expect(res.body).toEqual(ARCHIVED_ACTIVITY)
    })

    it.each([
      ['30 February', { startMmdd: 230, endMmdd: 430 }],
      ['31 April', { startMmdd: 1001, endMmdd: 431 }],
      ['day 0', { startMmdd: 1000, endMmdd: 430 }],
      ['the same start and end', { startMmdd: 501, endMmdd: 501 }],
    ])('answers 400 INVALID_SEASON for %s', async (_case, season) => {
      const res = await create({ ...newCourt, season }).expect(400)
      expect(res.body).toEqual(INVALID_SEASON)
    })

    it('accepts 29 February as a season end', async () => {
      const res = await create({ ...newCourt, season: { startMmdd: 1101, endMmdd: 229 } }).expect(201)
      expect(res.body.season).toEqual({ startMmdd: 1101, endMmdd: 229 })
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED at 200 non-archived resources', async () => {
      await fillResources(200 - 19)
      const res = await create(newCourt).expect(409)
      expect(res.body).toEqual(RESOURCE_LIMIT_REACHED)
    })

    it('validates the body and rejects undeclared properties', async () => {
      const empty = await create({}).expect(400)
      expect(empty.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'activityIds must be an array',
          'activityIds must contain at least 1 elements',
          'activityIds must contain no more than 10 elements',
          "All activityIds's elements must be unique",
          'each value in activityIds must be a UUID',
          'surface must be one of the following values: clay, carpet, concrete, hard, artificial_grass, wood, sand, other',
          'indoor must be a boolean value',
          'floodlights must be a boolean value',
          'season must be an object',
        ]),
      )
      const extra = await create({ ...newCourt, ...FOREIGN_FIELD_VALUES }).expect(400)
      expect(extra.body).toEqual(invalid(FOREIGN_FIELD_ERRORS))
      const bad = await create({
        ...newCourt,
        name: 'Kurt\u0007 7',
        activityIds: [ACT.squash, ACT.squash.toUpperCase(), 'squash'],
        surface: 'grass',
        season: { startMmdd: 1301, endMmdd: 30.5, extra: true },
      }).expect(400)
      expect(bad.body).toEqual(
        invalid([
          'name must not contain control characters.',
          "All activityIds's elements must be unique",
          'each value in activityIds must be a UUID',
          'surface must be one of the following values: clay, carpet, concrete, hard, artificial_grass, wood, sand, other',
          'season.property extra should not exist',
          'season.startMmdd must not be greater than 1231',
          'season.endMmdd must not be less than 101',
          'season.endMmdd must be an integer number',
        ]),
      )
      const many = await create({ ...newCourt, activityIds: Array.from({ length: 11 }, () => UNKNOWN_ID) }).expect(400)
      expect(many.body).toEqual(
        invalid(['activityIds must contain no more than 10 elements', "All activityIds's elements must be unique"]),
      )
    })
  })

  describe('[PATCH] /catalogue/resources/:resourceId', () => {
    it('is centre-admin only; another centre’s id, or its activity in the body, answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'patch', jih(resource(RES.hriste)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'patch', jih(resource(RES.severCourt1)), { name: 'Court 9' })
      await expectForeignCentre404(ctx.app, 'patch', jih(resource(RES.hriste)), {
        activityIds: [ACT.tenis, ACT.severTennis],
      })
      const unknown = await patch(UNKNOWN_ID, { name: 'X' }).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
    })

    it('replaces the served activities and audits the changed fields only', async () => {
      const res = await patch(RES.hriste, {
        activityIds: [ACT.nohejbal, ACT.beach],
        surface: null,
        season: { startMmdd: 401, endMmdd: 1031 },
      }).expect(200)
      const activityIds = [ACT.beach, ACT.nohejbal]
      expect(res.body).toEqual({ ...HRISTE, activityIds, surface: null, season: { startMmdd: 401, endMmdd: 1031 } })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'Resource',
          entityId: RES.hriste,
          oldValues: {
            activityIds: [ACT.tenis, ACT.nohejbal],
            surface: 'concrete',
            seasonStartMmdd: null,
            seasonEndMmdd: null,
          },
          newValues: { activityIds, surface: null, seasonStartMmdd: 401, seasonEndMmdd: 1031 },
        },
      ])
      const links = await inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
        tx.resourceActivity.findMany({ where: { resourceId: RES.hriste }, orderBy: { activityId: 'asc' } }),
      )
      expect(links.map((link) => link.activityId)).toEqual(activityIds)
      expect(links.find((link) => link.activityId === ACT.nohejbal)?.updatedBy).toBeNull()
      expect(links.find((link) => link.activityId === ACT.beach)?.updatedBy).toBe(ctx.adminAccountId)
    })

    it('writes no audit entry for a change to nothing', async () => {
      const res = await patch(RES.hriste, {
        name: 'Kurt 5',
        activityIds: [ACT.nohejbal, ACT.tenis],
        surface: 'concrete',
        season: null,
      }).expect(200)
      expect(res.body).toEqual(HRISTE)
      expect(await auditEntries()).toEqual([])
    })

    it('applies the name rule to renames and to new activities; its own name in a new case is fine', async () => {
      const rename = await patch(seededId(1), { name: 'KURT 4' }).expect(409)
      expect(rename.body).toEqual(NAME_TAKEN)
      const move = await patch(seededId(16), { activityIds: [ACT.squash] }).expect(409)
      expect(move.body).toEqual(NAME_TAKEN)
      await patch(seededId(1), { name: 'kurt 1' }).expect(200)
      await patch(seededId(16), { activityIds: [ACT.nohejbal] }).expect(200)
    })

    it('rejects adding an archived activity but keeps one the resource already serves', async () => {
      await call('post', `${activity(ACT.nohejbal)}/${ARCHIVE_PATH}`).expect(200)
      await call('post', `${activity(ACT.padel)}/${ARCHIVE_PATH}`).expect(200)
      const added = await patch(RES.hriste, { activityIds: [ACT.tenis, ACT.nohejbal, ACT.padel] }).expect(409)
      expect(added.body).toEqual(ARCHIVED_ACTIVITY)
      const kept = await patch(RES.hriste, { name: 'Hřiště A', activityIds: [ACT.tenis, ACT.nohejbal] }).expect(200)
      expect(kept.body).toMatchObject({ name: 'Hřiště A', activityIds: [ACT.tenis, ACT.nohejbal] })
    })

    it('keeps a live resource serving one live activity; an archived resource is not held to it', async () => {
      await call('post', `${activity(ACT.nohejbal)}/${ARCHIVE_PATH}`).expect(200)
      const res = await patch(RES.hriste, { activityIds: [ACT.nohejbal] }).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CATALOGUE_ITEM_ARCHIVED',
        message: 'A resource must serve at least one activity that is not archived.',
      })
      await call('post', archiveOf(RES.hriste)).expect(200)
      const archived = await patch(RES.hriste, { activityIds: [ACT.nohejbal] }).expect(200)
      expect(archived.body).toMatchObject({ activityIds: [ACT.nohejbal] })
    })

    it('derives the activity’s surfaces and season from its non-archived resources (RES-3, RES-8)', async () => {
      await patch(seededId(15), { surface: null }).expect(200)
      await call('post', archiveOf(RES.hriste)).expect(200)
      const tenis = await call('get', activity(ACT.tenis)).expect(200)
      expect(tenis.body).toMatchObject({ resourceCount: 4, surfaces: ['clay', 'concrete'], season: null })
      const nohejbal = await call('get', activity(ACT.nohejbal)).expect(200)
      expect(nohejbal.body).toMatchObject({ resourceCount: 0, surfaces: [], season: null })

      await patch(seededId(17), { season: { startMmdd: 501, endMmdd: 1031 } }).expect(200)
      const differing = await call('get', activity(ACT.beach)).expect(200)
      expect(differing.body).toMatchObject({ resourceCount: 2, surfaces: ['sand'], season: null })
      await patch(seededId(18), { season: { startMmdd: 501, endMmdd: 1031 } }).expect(200)
      const shared = await call('get', activity(ACT.beach)).expect(200)
      expect(shared.body).toMatchObject({ season: { startMmdd: 501, endMmdd: 1031 } })
    })

    it('validates the body and rejects undeclared properties', async () => {
      const nulls = await patch(RES.hriste, { name: null, activityIds: null, indoor: null }).expect(400)
      expect(nulls.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'activityIds must be an array',
          'activityIds must contain at least 1 elements',
          'activityIds must contain no more than 10 elements',
          "All activityIds's elements must be unique",
          'each value in activityIds must be a UUID',
          'indoor must be a boolean value',
        ]),
      )
      const season = await patch(RES.hriste, { season: { startMmdd: 431, endMmdd: 501 } }).expect(400)
      expect(season.body).toEqual(INVALID_SEASON)
      const extra = await patch(RES.hriste, FOREIGN_FIELD_VALUES).expect(400)
      expect(extra.body).toEqual(invalid(FOREIGN_FIELD_ERRORS))
    })
  })

  describe('[POST] /catalogue/resources/:resourceId/archive · /restore', () => {
    it('is centre-admin only; another centre’s id answers 404 (XC-3)', async () => {
      for (const url of [archiveOf(RES.hriste), restoreOf(RES.hriste)]) {
        await expectStaffProtected(ctx.app, 'post', jih(url), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      }
      await expectForeignCentre404(ctx.app, 'post', jih(archiveOf(RES.severCourt1)))
      await expectForeignCentre404(ctx.app, 'post', jih(restoreOf(RES.severCourt1)))
    })

    it('archives and restores idempotently, with one audit entry per change', async () => {
      const archived = await call('post', archiveOf(RES.hriste)).expect(200)
      expect(archived.body).toEqual({ ...HRISTE, archivedAt: expect.any(String) })
      expect((await call('post', archiveOf(RES.hriste)).expect(200)).body).toEqual(archived.body)
      expect((await call('post', restoreOf(RES.hriste)).expect(200)).body).toEqual(HRISTE)
      await call('post', restoreOf(RES.hriste)).expect(200)

      const archivedAt = archived.body.archivedAt as string
      const entry = (oldValues: object, newValues: object) => ({
        actorAccountId: ctx.adminAccountId,
        entityType: 'Resource',
        entityId: RES.hriste,
        oldValues,
        newValues,
      })
      expect(await auditEntries()).toEqual([
        entry({ archivedAt: null }, { archivedAt }),
        entry({ archivedAt }, { archivedAt: null }),
      ])
    })

    it('restores only while one of its activities is not archived', async () => {
      await call('post', archiveOf(RES.hriste)).expect(200)
      await call('post', `${activity(ACT.tenis)}/${ARCHIVE_PATH}`).expect(200)
      await call('post', `${activity(ACT.nohejbal)}/${ARCHIVE_PATH}`).expect(200)
      const res = await call('post', restoreOf(RES.hriste)).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CATALOGUE_ITEM_ARCHIVED',
        message: 'Every activity of this resource is archived.',
      })
      await call('post', `${activity(ACT.nohejbal)}/${RESTORE_PATH}`).expect(200)
      await call('post', restoreOf(RES.hriste)).expect(200)
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED on a restore at 200 non-archived resources', async () => {
      await call('post', archiveOf(RES.hriste)).expect(200)
      await fillResources(200 - 18)
      const res = await call('post', restoreOf(RES.hriste)).expect(409)
      expect(res.body).toEqual(RESOURCE_LIMIT_REACHED)
    })

    it('answers 409 RESOURCE_NAME_TAKEN on a restore whose name was taken meanwhile', async () => {
      await call('post', archiveOf(RES.squashKurt4)).expect(200)
      await create({ ...newCourt, name: 'Kurt 4' }).expect(201)
      const res = await call('post', restoreOf(RES.squashKurt4)).expect(409)
      expect(res.body).toEqual(NAME_TAKEN)
    })
  })
})
