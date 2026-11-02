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
const ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`
const activity = (id: string) => `${ACTIVITIES}/${id}`
const archiveOf = (id: string) => `${activity(id)}/${ARCHIVE_PATH}`
const restoreOf = (id: string) => `${activity(id)}/${RESTORE_PATH}`
const jih = (path: string) => centreUrl('jih', path)

const LENGTHS_INVALID = {
  statusCode: 400,
  code: 'INVALID_BOOKING_LENGTHS',
  message: 'The booking lengths must be distinct multiples of the slot between the minimum and the maximum.',
}
const PICK_MODE_DISABLED = {
  statusCode: 400,
  code: 'PICK_MODE_DISABLED',
  message: 'The default pick mode must be enabled.',
}
const NAME_TAKEN = {
  statusCode: 409,
  code: 'ACTIVITY_NAME_TAKEN',
  message: 'Another activity of this centre already has this name.',
}
const LIMIT_REACHED = {
  statusCode: 409,
  code: 'CATALOGUE_LIMIT_REACHED',
  message: 'The centre already has the maximum number of activities.',
}

/** A seeded jih activity as the api answers it (design §9). */
const seeded = (
  id: string,
  name: string,
  sortOrder: number,
  [slotMinutes, minMinutes, maxMinutes]: [number, number, number],
  offeredMinutes: number[],
  defaultPickMode: string,
  {
    sportPreset,
    racket,
    ...derived
  }: {
    sportPreset: string
    racket: boolean
    resourceCount: number
    surfaces: string[]
    season?: { startMmdd: number; endMmdd: number }
  },
) => ({
  id,
  name,
  sportPreset,
  racket,
  sortOrder,
  slotMinutes,
  minMinutes,
  maxMinutes,
  offeredMinutes,
  horizonDays: 14,
  defaultPickMode,
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
  bookable: true,
  paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
  archivedAt: null as string | null,
  season: null,
  ...derived,
})

const SQUASH = seeded(ACT.squash, 'Squash', 0, [30, 30, 120], [30, 60, 90, 120], 'calendar', {
  sportPreset: 'squash',
  racket: true,
  resourceCount: 6,
  surfaces: ['wood'],
})
const BADMINTON = seeded(ACT.badminton, 'Badminton', 1, [30, 60, 120], [60, 90, 120], 'time_slots', {
  sportPreset: 'badminton',
  racket: true,
  resourceCount: 4,
  surfaces: [],
})
const PADEL = seeded(ACT.padel, 'Padel', 2, [30, 60, 90], [60, 90], 'time_slots', {
  sportPreset: 'padel',
  racket: true,
  resourceCount: 2,
  surfaces: ['artificial_grass'],
})
const TENIS = seeded(ACT.tenis, 'Tenis', 3, [60, 60, 120], [60, 120], 'calendar', {
  sportPreset: 'tennis',
  racket: true,
  resourceCount: 5,
  surfaces: ['clay', 'carpet', 'concrete'],
})
const BEACH = seeded(ACT.beach, 'Beach volejbal', 4, [60, 60, 120], [60, 120], 'calendar', {
  sportPreset: 'beach_volleyball',
  racket: false,
  resourceCount: 2,
  surfaces: ['sand'],
  season: { startMmdd: 501, endMmdd: 930 },
})
const NOHEJBAL = seeded(ACT.nohejbal, 'Nohejbal', 5, [60, 60, 120], [60, 120], 'calendar', {
  sportPreset: 'nohejbal',
  racket: false,
  resourceCount: 1,
  surfaces: ['concrete'],
})
const SEEDED = [SQUASH, BADMINTON, PADEL, TENIS, BEACH, NOHEJBAL]

const page = (data: object[], total = data.length) => ({ data, pageSize: 100, pageNumber: 0, pageCount: 1, total })

describe('ActivitiesController', () => {
  const { ctx, call, auditEntries } = catalogueSpec()

  /** Fills jih up to `count` non-archived activities with plain rows. */
  const fillActivities = (count: number) =>
    inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
      tx.activity.createMany({
        data: Array.from({ length: count - SEEDED.length }, (_, i) => ({
          centreId: CENTRE_IDS.jih,
          name: `Aktivita ${String(i)}`,
          sortOrder: 10 + i,
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60],
          horizonDays: 14,
        })),
      }),
    )

  describe('[GET] /catalogue/activities', () => {
    it('is reception-readable, and another centre’s staff get the unknown-route 404', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(ACTIVITIES), { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await call('get', ACTIVITIES, { identity: 'test-sever-admin' }).expect(404)
      expect(foreign.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
    })

    it('lists the six seeded activities in order with their resource count, surfaces and season (RES-8)', async () => {
      const res = await call('get', ACTIVITIES, { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(page(SEEDED))
    })

    it('hides archived activities unless includeArchived=true', async () => {
      const archived = await call('post', archiveOf(ACT.padel)).expect(200)
      const active = await call('get', ACTIVITIES, { identity: 'test-reception' }).expect(200)
      expect(active.body).toEqual(page([SQUASH, BADMINTON, TENIS, BEACH, NOHEJBAL]))

      const all = await call('get', `${ACTIVITIES}?includeArchived=true`, { identity: 'test-reception' }).expect(200)
      expect(all.body).toEqual(
        page([SQUASH, BADMINTON, { ...PADEL, archivedAt: archived.body.archivedAt }, TENIS, BEACH, NOHEJBAL]),
      )
      const none = await call('get', `${ACTIVITIES}?includeArchived=false`, { identity: 'test-reception' }).expect(200)
      expect(none.body.total).toBe(5)
    })

    it('pages, and rejects a malformed query', async () => {
      const res = await call('get', `${ACTIVITIES}?pageSize=2&pageNumber=1`, { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual({ data: [PADEL, TENIS], pageSize: 2, pageNumber: 1, pageCount: 3, total: 6 })

      const bad = await call('get', `${ACTIVITIES}?includeArchived=yes&centreId=x`, { identity: 'test-reception' })
      expect(bad.status).toBe(400)
      expect(bad.body).toEqual(
        invalid(['property centreId should not exist', 'includeArchived must be a boolean value']),
      )
    })
  })

  describe('[GET] /catalogue/activities/:activityId', () => {
    it('is reception-readable; another centre’s id or an unknown one answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(activity(ACT.squash)), { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(ctx.app, 'get', jih(activity(ACT.severTennis)))
      const unknown = await call('get', activity(UNKNOWN_ID)).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
      const malformed = await call('get', activity('squash')).expect(400)
      expect(malformed.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed (uuid is expected)',
      })
    })

    it('answers one activity, archived ones included', async () => {
      const res = await call('get', activity(ACT.tenis), { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(TENIS)
      // An upper-case UUID passes ParseUUIDPipe; the derived fields still come from the row's id (review of T2).
      const upper = await call('get', activity(ACT.tenis.toUpperCase()), { identity: 'test-reception' }).expect(200)
      expect(upper.body).toEqual(TENIS)
      const archived = await call('post', archiveOf(ACT.beach)).expect(200)
      const again = await call('get', activity(ACT.beach), { identity: 'test-reception' }).expect(200)
      expect(again.body).toEqual({ ...BEACH, archivedAt: archived.body.archivedAt })
    })
  })

  describe('[POST] /catalogue/activities', () => {
    it('is centre-admin only', async () => {
      await expectStaffProtected(ctx.app, 'post', jih(ACTIVITIES), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('creates the activity last with the §2.1 defaults, trims the name and audits it', async () => {
      const res = await call('post', ACTIVITIES, { body: { name: '  Florbal\n', slotMinutes: 15 } }).expect(201)
      const created = {
        id: expect.any(String),
        name: 'Florbal',
        sportPreset: null,
        racket: false,
        sortOrder: 6,
        slotMinutes: 15,
        minMinutes: 15,
        maxMinutes: 120,
        offeredMinutes: [60],
        horizonDays: 14,
        defaultPickMode: 'calendar',
        calendarModeEnabled: true,
        timeSlotsModeEnabled: true,
        bookable: true,
        paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
        archivedAt: null,
        resourceCount: 0,
        surfaces: [],
        season: null,
      }
      expect(res.body).toEqual(created)
      const row = await inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
        tx.activity.findUniqueOrThrow({ where: { id: res.body.id as string } }),
      )
      expect(row.updatedBy).toBe(ctx.adminAccountId)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'Activity',
          entityId: res.body.id,
          oldValues: null,
          newValues: {
            name: 'Florbal',
            sportPreset: null,
            customRacket: false,
            sortOrder: 6,
            slotMinutes: 15,
            minMinutes: 15,
            maxMinutes: 120,
            offeredMinutes: [60],
            horizonDays: 14,
            defaultPickMode: 'calendar',
            calendarModeEnabled: true,
            timeSlotsModeEnabled: true,
            bookable: true,
            paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
          },
        },
      ])

      const hourly = await call('post', ACTIVITIES, { body: { name: 'Golf', slotMinutes: 60 } }).expect(201)
      expect(hourly.body).toMatchObject({ sortOrder: 7, minMinutes: 60, maxMinutes: 120, offeredMinutes: [60] })
    })

    it('answers 409 ACTIVITY_NAME_TAKEN for a name taken case-insensitively; an archived holder frees it', async () => {
      const taken = await call('post', ACTIVITIES, { body: { name: 'SQUASH', slotMinutes: 30 } }).expect(409)
      expect(taken.body).toEqual(NAME_TAKEN)
      expect(await auditEntries()).toEqual([])

      await call('post', archiveOf(ACT.squash)).expect(200)
      const reused = await call('post', ACTIVITIES, { body: { name: 'squash', slotMinutes: 30 } }).expect(201)
      expect(reused.body).toMatchObject({ name: 'squash', archivedAt: null })
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED at 50 non-archived activities', async () => {
      await fillActivities(50)
      const res = await call('post', ACTIVITIES, { body: { name: 'Florbal', slotMinutes: 60 } }).expect(409)
      expect(res.body).toEqual(LIMIT_REACHED)
      await call('post', archiveOf(ACT.padel)).expect(200)
      await call('post', ACTIVITIES, { body: { name: 'Florbal', slotMinutes: 60 } }).expect(201)
    })

    it('validates the body and rejects undeclared properties', async () => {
      const empty = await call('post', ACTIVITIES, { body: {} }).expect(400)
      expect(empty.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'slotMinutes must be one of the following values: 15, 30, 60',
        ]),
      )
      const extra = await call('post', ACTIVITIES, {
        body: { name: 'Florbal', slotMinutes: 30, ...FOREIGN_FIELD_VALUES },
      }).expect(400)
      expect(extra.body).toEqual(invalid(FOREIGN_FIELD_ERRORS))
      const bad = await call('post', ACTIVITIES, {
        body: { name: `Flor\u0000bal${'x'.repeat(60)}`, slotMinutes: 45 },
      }).expect(400)
      expect(bad.body).toEqual(
        invalid([
          'name must be shorter than or equal to 60 characters',
          'name must not contain control characters.',
          'slotMinutes must be one of the following values: 15, 30, 60',
        ]),
      )
      const blank = await call('post', ACTIVITIES, { body: { name: ' \t ', slotMinutes: 30 } }).expect(400)
      expect(blank.body).toEqual(invalid(['name must be longer than or equal to 1 characters']))
      expect(await auditEntries()).toEqual([])
    })
  })

  describe('[PATCH] /catalogue/activities/:activityId', () => {
    const patch = (body: object, id: string = ACT.squash) => call('patch', activity(id), { body })

    it('is centre-admin only; another centre’s id answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'patch', jih(activity(ACT.squash)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'patch', jih(activity(ACT.severTennis)), { horizonDays: 21 })
      const unknown = await patch({ horizonDays: 21 }, UNKNOWN_ID).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
    })

    it('saves the merged settings, offered lengths ascending, and audits the changed fields only', async () => {
      const res = await patch({
        slotMinutes: 15,
        minMinutes: 15,
        maxMinutes: 240,
        offeredMinutes: [90, 15, 45],
        horizonDays: 21,
        defaultPickMode: 'time_slots',
        calendarModeEnabled: false,
      }).expect(200)
      expect(res.body).toEqual({
        ...SQUASH,
        slotMinutes: 15,
        minMinutes: 15,
        maxMinutes: 240,
        offeredMinutes: [15, 45, 90],
        horizonDays: 21,
        defaultPickMode: 'time_slots',
        calendarModeEnabled: false,
      })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'Activity',
          entityId: ACT.squash,
          oldValues: {
            slotMinutes: 30,
            minMinutes: 30,
            maxMinutes: 120,
            offeredMinutes: [30, 60, 90, 120],
            horizonDays: 14,
            defaultPickMode: 'calendar',
            calendarModeEnabled: true,
          },
          newValues: {
            slotMinutes: 15,
            minMinutes: 15,
            maxMinutes: 240,
            offeredMinutes: [15, 45, 90],
            horizonDays: 21,
            defaultPickMode: 'time_slots',
            calendarModeEnabled: false,
          },
        },
      ])
    })

    it('writes no audit entry for a change to nothing', async () => {
      const res = await patch({ name: 'Squash', horizonDays: 14, offeredMinutes: [120, 90, 60, 30] }).expect(200)
      expect(res.body).toEqual(SQUASH)
      expect(await auditEntries()).toEqual([])
    })

    it.each([
      ['an offered length off the slot', { offeredMinutes: [45] }],
      ['an offered length above the maximum', { offeredMinutes: [150] }],
      ['an offered length below the minimum', { minMinutes: 60, offeredMinutes: [30, 60] }],
      ['repeated offered lengths', { offeredMinutes: [60, 60] }],
      ['a minimum off the slot', { minMinutes: 45 }],
      ['a maximum off the slot', { maxMinutes: 135 }],
      ['a minimum above the maximum', { minMinutes: 120, maxMinutes: 90, offeredMinutes: [90] }],
      ['a slot above the minimum', { slotMinutes: 60 }],
    ])('answers 400 INVALID_BOOKING_LENGTHS for %s', async (_case, body) => {
      const res = await patch(body).expect(400)
      expect(res.body).toEqual(LENGTHS_INVALID)
      expect(await auditEntries()).toEqual([])
    })

    it('answers 400 PICK_MODE_DISABLED when the default mode is off', async () => {
      const off = await patch({ calendarModeEnabled: false }).expect(400)
      expect(off.body).toEqual(PICK_MODE_DISABLED)
      const both = await patch({ calendarModeEnabled: false, timeSlotsModeEnabled: false }).expect(400)
      expect(both.body).toEqual(PICK_MODE_DISABLED)
      const badminton = await patch({ timeSlotsModeEnabled: false }, ACT.badminton).expect(400)
      expect(badminton.body).toEqual(PICK_MODE_DISABLED)
      await patch({ timeSlotsModeEnabled: false }).expect(200)
    })

    it('answers 409 ACTIVITY_NAME_TAKEN on a rename to another activity’s name; its own name in a new case is fine', async () => {
      const taken = await patch({ name: 'badminton' }).expect(409)
      expect(taken.body).toEqual(NAME_TAKEN)
      const own = await patch({ name: 'SQUASH' }).expect(200)
      expect(own.body).toMatchObject({ name: 'SQUASH' })
    })

    it('validates ranges and types and rejects undeclared properties', async () => {
      const bad = await patch({
        minMinutes: 10,
        maxMinutes: 490,
        offeredMinutes: [30.5],
        horizonDays: 366,
        defaultPickMode: 'list',
        calendarModeEnabled: 'yes',
      }).expect(400)
      expect(bad.body).toEqual(
        invalid([
          'minMinutes must not be less than 15',
          'maxMinutes must not be greater than 480',
          'each value in offeredMinutes must be an integer number',
          'horizonDays must not be greater than 365',
          'defaultPickMode must be one of the following values: calendar, time_slots',
          'calendarModeEnabled must be a boolean value',
        ]),
      )
      const counts = await patch({ offeredMinutes: [], horizonDays: 0 }).expect(400)
      expect(counts.body).toEqual(
        invalid(['offeredMinutes must contain at least 1 elements', 'horizonDays must not be less than 1']),
      )
      const many = await patch({ offeredMinutes: [30, 60, 90, 120, 150, 180, 210, 240, 270] }).expect(400)
      expect(many.body).toEqual(invalid(['offeredMinutes must contain no more than 8 elements']))
      const nulls = await patch({ name: null, slotMinutes: null }).expect(400)
      expect(nulls.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'slotMinutes must be one of the following values: 15, 30, 60',
        ]),
      )
      const extra = await patch(FOREIGN_FIELD_VALUES).expect(400)
      expect(extra.body).toEqual(invalid(FOREIGN_FIELD_ERRORS))
    })
  })

  describe('[POST] /catalogue/activities/:activityId/archive · /restore', () => {
    it('is centre-admin only; another centre’s id answers 404 (XC-3)', async () => {
      for (const url of [archiveOf(ACT.squash), restoreOf(ACT.squash)]) {
        await expectStaffProtected(ctx.app, 'post', jih(url), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      }
      await expectForeignCentre404(ctx.app, 'post', jih(archiveOf(ACT.severTennis)))
      await expectForeignCentre404(ctx.app, 'post', jih(restoreOf(ACT.severTennis)))
    })

    it('archives and restores idempotently, with one audit entry per change', async () => {
      const archived = await call('post', archiveOf(ACT.nohejbal)).expect(200)
      expect(archived.body).toEqual({ ...NOHEJBAL, archivedAt: expect.any(String) })
      const again = await call('post', archiveOf(ACT.nohejbal)).expect(200)
      expect(again.body).toEqual(archived.body)

      const restored = await call('post', restoreOf(ACT.nohejbal)).expect(200)
      expect(restored.body).toEqual(NOHEJBAL)
      await call('post', restoreOf(ACT.nohejbal)).expect(200)

      const entry = (oldValues: object, newValues: object) => ({
        actorAccountId: ctx.adminAccountId,
        entityType: 'Activity',
        entityId: ACT.nohejbal,
        oldValues,
        newValues,
      })
      const archivedAt = archived.body.archivedAt as string
      expect(await auditEntries()).toEqual([
        entry({ archivedAt: null }, { archivedAt }),
        entry({ archivedAt }, { archivedAt: null }),
      ])
    })

    it('keeps the archived activity’s resources in the resource list (design §2.7)', async () => {
      await call('post', archiveOf(ACT.nohejbal)).expect(200)
      const res = await call('get', `/${CATALOGUE_TAG}/${RESOURCES_PATH}?activityId=${ACT.nohejbal}`).expect(200)
      expect(res.body.data).toEqual([expect.objectContaining({ id: CATALOGUE_IDS.resources.hriste, archivedAt: null })])
    })

    it('answers 409 ACTIVITY_NAME_TAKEN on a restore whose name was taken meanwhile (the P2002 by model)', async () => {
      await call('post', archiveOf(ACT.squash)).expect(200)
      await call('post', ACTIVITIES, { body: { name: 'Squash', slotMinutes: 30 } }).expect(201)
      const before = await auditEntries()
      const res = await call('post', restoreOf(ACT.squash)).expect(409)
      expect(res.body).toEqual(NAME_TAKEN)
      expect(await auditEntries()).toEqual(before)
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED on a restore at the limit', async () => {
      await call('post', archiveOf(ACT.padel)).expect(200)
      await fillActivities(51)
      const res = await call('post', restoreOf(ACT.padel)).expect(409)
      expect(res.body).toEqual(LIMIT_REACHED)
    })
  })
})
