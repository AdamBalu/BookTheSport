import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  ACTIVITIES_PATH as BOOKING_ACTIVITIES_PATH,
  BOOKING_PATH,
  DAY_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_PATH,
  SLOTS_PATH,
} from '../../src/booking/config'
import { ACTIVITIES_PATH, CATALOGUE_TAG, RESOURCES_PATH } from '../../src/catalogue/config'
import { catalogueSpec, invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const ACT = CATALOGUE_IDS.activities
const RES = CATALOGUE_IDS.resources
const ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`
const RESOURCES = `/${CATALOGUE_TAG}/${RESOURCES_PATH}`
const activityPath = (id: string) => `${ACTIVITIES}/${id}`
const resourcePath = (id: string) => `${RESOURCES}/${id}`
const jih = (path: string) => centreUrl('jih', path)
const BOOKING_ACTIVITIES = `/${BOOKING_PATH}/${BOOKING_ACTIVITIES_PATH}`
const BOOKING_DAY = `/${BOOKING_PATH}/${DAY_PATH}`
const BOOKING_SLOTS = `/${BOOKING_PATH}/${SLOTS_PATH}`
const CALENDAR = `/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}`
const NOW = '2026-11-02T08:00:00.000Z'
const MON = '2026-11-02'

const RACKET_NOT_CUSTOM = {
  statusCode: 400,
  code: 'ACTIVITY_RACKET_NOT_CUSTOM',
  message: 'The racket setting applies to a custom sport only.',
}
const NAME_NOT_OTHER = {
  statusCode: 400,
  code: 'SURFACE_NAME_NOT_OTHER',
  message: 'A surface name goes with the surface Other only.',
}
const SPORT_PRESET_INVALID =
  'sportPreset must be one of the following values: squash, badminton, tennis, padel, table_tennis, pickleball, ' +
  'volleyball, beach_volleyball, nohejbal, basketball, football, floorball, handball, bowling, billiards, climbing, ' +
  'fitness, group_class, swimming, ice_skating, sauna, wellness, massage, kids_club'
const HEARTS_40 = '❤️'.repeat(40)
const SURFACE_NAME_TOO_LONG = 'surfaceName must be shorter than or equal to 40 characters'
const NEW_COURT = { activityIds: [ACT.squash], indoor: true, floodlights: false, season: null }

describe('Sport presets and surface names (RES-9, RES-10)', () => {
  const { ctx, call, auditEntries } = catalogueSpec()

  const createActivity = (body: object) => call('post', ACTIVITIES, { body })
  const patchActivity = (id: string, body: object) => call('patch', activityPath(id), { body })
  const createResource = (body: object) => call('post', RESOURCES, { body: { ...NEW_COURT, ...body } })
  const patchResource = (id: string, body: object) => call('patch', resourcePath(id), { body })
  const newActivity = async (body: object): Promise<string> =>
    (await createActivity({ name: 'Nový sport', slotMinutes: 30, ...body }).expect(201)).body.id as string
  const newCourt = async (body: object): Promise<string> =>
    (await createResource({ name: 'Kurt 7', surface: 'other', ...body }).expect(201)).body.id as string
  const activityRow = (id: string) =>
    inCentre(ctx.db, CENTRE_IDS.jih, (tx) => tx.activity.findUniqueOrThrow({ where: { id } }))
  const resourceRow = (id: string) =>
    inCentre(ctx.db, CENTRE_IDS.jih, (tx) => tx.resource.findUniqueOrThrow({ where: { id } }))
  /** The last audit entry of a row: changed fields only. */
  const lastAudit = async (id: string) => {
    const entries = await auditEntries()
    const entry = entries.filter((candidate) => candidate.entityId === id).at(-1)
    return { oldValues: entry?.oldValues, newValues: entry?.newValues }
  }

  describe('[POST] /catalogue/activities', () => {
    it('stores a preset beside the name as sent, and reads its racket mark from the preset', async () => {
      const res = await createActivity({ name: 'Kurt na squash', slotMinutes: 30, sportPreset: 'squash' }).expect(201)
      expect(res.body).toMatchObject({ name: 'Kurt na squash', sportPreset: 'squash', racket: true })
      const row = await activityRow(res.body.id as string)
      expect({ sportPreset: row.sportPreset, customRacket: row.customRacket }).toEqual({
        sportPreset: 'squash',
        customRacket: false,
      })
    })

    it('without the new keys is a custom sport that is not a racket sport', async () => {
      const res = await createActivity({ name: 'Minigolf', slotMinutes: 30 }).expect(201)
      expect(res.body).toMatchObject({ name: 'Minigolf', sportPreset: null, racket: false })
    })

    it('reads a preset that is not a racket sport as such', async () => {
      const res = await createActivity({ name: 'Dráhy', slotMinutes: 30, sportPreset: 'bowling' }).expect(201)
      expect(res.body).toMatchObject({ sportPreset: 'bowling', racket: false })
    })

    it('lets two activities share a preset, each with its own name (decision 5)', async () => {
      const outdoor = await createActivity({ name: 'Tenis venku', slotMinutes: 60, sportPreset: 'tennis' }).expect(201)
      const indoor = await createActivity({ name: 'Tenis hala', slotMinutes: 60, sportPreset: 'tennis' }).expect(201)
      expect([outdoor.body.name, outdoor.body.sportPreset, indoor.body.name, indoor.body.sportPreset]).toEqual([
        'Tenis venku',
        'tennis',
        'Tenis hala',
        'tennis',
      ])
    })

    it('takes the racket switch on a custom sport, explicit null included', async () => {
      const res = await createActivity({ name: 'Ricochet', slotMinutes: 30, sportPreset: null, racket: true }).expect(
        201,
      )
      expect(res.body).toMatchObject({ sportPreset: null, racket: true })
      expect((await activityRow(res.body.id as string)).customRacket).toBe(true)
    })

    it('400 ACTIVITY_RACKET_NOT_CUSTOM for the switch on a preset, and racket false is always fine', async () => {
      const refused = await createActivity({ name: 'Tenis', slotMinutes: 60, sportPreset: 'tennis', racket: true })
      expect({ status: refused.status, body: refused.body }).toEqual({ status: 400, body: RACKET_NOT_CUSTOM })
      const fine = await createActivity({ name: 'Bowling', slotMinutes: 60, sportPreset: 'bowling', racket: false })
      expect(fine.status).toBe(201)
      expect(fine.body).toMatchObject({ sportPreset: 'bowling', racket: false })
    })

    it('400 for an unknown preset, a racket that is no boolean and an unknown field', async () => {
      const res = await createActivity({
        name: 'X',
        slotMinutes: 30,
        sportPreset: 'curling',
        racket: 'yes',
        icon: 'court',
      }).expect(400)
      expect(res.body).toEqual(
        invalid(['property icon should not exist', SPORT_PRESET_INVALID, 'racket must be a boolean value']),
      )
    })
  })

  describe('[PATCH] /catalogue/activities/:id', () => {
    it('a new name keeps the preset, and a new preset keeps the name (decision 4)', async () => {
      const id = await newActivity({ name: 'Squash 2', sportPreset: 'squash' })
      const renamed = await patchActivity(id, { name: 'Kurt na squash' }).expect(200)
      expect(renamed.body).toMatchObject({ name: 'Kurt na squash', sportPreset: 'squash', racket: true })
      const moved = await patchActivity(id, { sportPreset: 'padel' }).expect(200)
      expect(moved.body).toMatchObject({ name: 'Kurt na squash', sportPreset: 'padel', racket: true })
    })

    it('a preset clears a custom sport’s switch, as the CHECK needs, and it stays off back on custom', async () => {
      const id = await newActivity({ sportPreset: null, racket: true })
      const bowling = await patchActivity(id, { sportPreset: 'bowling' }).expect(200)
      expect(bowling.body).toMatchObject({ sportPreset: 'bowling', racket: false })
      expect((await activityRow(id)).customRacket).toBe(false)
      const custom = await patchActivity(id, { sportPreset: null }).expect(200)
      expect(custom.body).toMatchObject({ sportPreset: null, racket: false })
    })

    it('keeps a custom sport’s switch through other edits and turns it off on request', async () => {
      const id = await newActivity({ racket: true })
      await patchActivity(id, { name: 'Přejmenováno', horizonDays: 21 }).expect(200)
      expect((await activityRow(id)).customRacket).toBe(true)
      const off = await patchActivity(id, { racket: false }).expect(200)
      expect(off.body).toMatchObject({ sportPreset: null, racket: false })
    })

    it('turns the switch on together with leaving a preset', async () => {
      const id = await newActivity({ sportPreset: 'tennis' })
      const res = await patchActivity(id, { sportPreset: null, racket: true }).expect(200)
      expect(res.body).toMatchObject({ sportPreset: null, racket: true })
    })

    it.each([
      ['the switch on a row with a preset', { racket: true }],
      ['the switch together with a preset', { sportPreset: 'padel', racket: true }],
    ])('400 ACTIVITY_RACKET_NOT_CUSTOM for %s, and the row stays', async (_name, body) => {
      const id = await newActivity({ sportPreset: 'tennis' })
      const res = await patchActivity(id, body)
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: RACKET_NOT_CUSTOM })
      const row = await activityRow(id)
      expect({ sportPreset: row.sportPreset, customRacket: row.customRacket }).toEqual({
        sportPreset: 'tennis',
        customRacket: false,
      })
    })

    it('400 ACTIVITY_RACKET_NOT_CUSTOM for a preset sent with the switch on a custom row, never a raw 23514', async () => {
      const id = await newActivity({ racket: true })
      const res = await patchActivity(id, { sportPreset: 'padel', racket: true })
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: RACKET_NOT_CUSTOM })
    })

    it('audits a changed preset and switch, old and new', async () => {
      const id = await newActivity({ racket: true })
      await patchActivity(id, { sportPreset: 'bowling' }).expect(200)
      expect(await lastAudit(id)).toEqual({
        oldValues: { sportPreset: null, customRacket: true },
        newValues: { sportPreset: 'bowling', customRacket: false },
      })
    })
  })

  describe('[POST] /catalogue/resources', () => {
    it('stores a surface name on `other`, and it reads back everywhere staff read it', async () => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other', surfaceName: ' Tartan\n' }).expect(201)
      expect(res.body).toMatchObject({ surface: 'other', surfaceName: 'Tartan' })
      const read = await call('get', resourcePath(res.body.id as string), { identity: 'test-reception' }).expect(200)
      expect(read.body).toMatchObject({ surface: 'other', surfaceName: 'Tartan' })
    })

    it('without the key has no name, on any surface', async () => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other' }).expect(201)
      expect(res.body).toMatchObject({ surface: 'other', surfaceName: null })
    })

    it.each([
      ['a stated surface other than `other`', 'clay'],
      ['no surface at all, which a plain = in the CHECK would let by', null],
    ])('400 SURFACE_NAME_NOT_OTHER on %s', async (_name, surface) => {
      const res = await createResource({ name: 'Kurt 7', surface, surfaceName: 'x' })
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: NAME_NOT_OTHER })
    })

    it.each([
      ['over 40 characters', 'x'.repeat(41), 'surfaceName must be shorter than or equal to 40 characters'],
      ['nothing but spaces', '   ', 'surfaceName must be longer than or equal to 1 characters'],
      ['markup', '<b>', 'surfaceName must not contain markup.'],
    ])('400 for a name of %s', async (_name, surfaceName, message) => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other', surfaceName }).expect(400)
      expect(res.body).toEqual(invalid([message]))
    })

    // ❤️ is two code points. class-validator's `Length` counts one, the column's CHECK two (review MEDIUM).
    it('400, never a raw 23514, for a name of 40 emoji with a variation selector', async () => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other', surfaceName: HEARTS_40 }).expect(400)
      expect(res.body).toEqual(invalid([SURFACE_NAME_TOO_LONG]))
    })

    it('takes 40 code points of emoji, as the CHECK counts them', async () => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other', surfaceName: '❤️'.repeat(20) }).expect(201)
      expect(res.body.surfaceName).toBe('❤️'.repeat(20))
    })

    it('takes exactly 40 characters', async () => {
      const res = await createResource({ name: 'Kurt 7', surface: 'other', surfaceName: 'x'.repeat(40) }).expect(201)
      expect(res.body.surfaceName).toBe('x'.repeat(40))
    })
  })

  describe('[PATCH] /catalogue/resources/:id', () => {
    it('400, never a raw 23514, for a name of 40 emoji with a variation selector, and the row stays', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const res = await patchResource(id, { surfaceName: HEARTS_40 }).expect(400)
      expect(res.body).toEqual(invalid([SURFACE_NAME_TOO_LONG]))
      expect((await resourceRow(id)).surfaceName).toBe('Tartan')
    })

    it('a move off `other` with no name key clears the stored name, as the CHECK needs (design §5)', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const clay = await patchResource(id, { surface: 'clay' }).expect(200)
      expect(clay.body).toMatchObject({ surface: 'clay', surfaceName: null })
      expect((await resourceRow(id)).surfaceName).toBeNull()
      const back = await patchResource(id, { surface: 'other' }).expect(200)
      expect(back.body).toMatchObject({ surface: 'other', surfaceName: null })
    })

    it('a move to no surface clears the name too', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const res = await patchResource(id, { surface: null }).expect(200)
      expect(res.body).toMatchObject({ surface: null, surfaceName: null })
    })

    it('keeps the name through other edits and on `other` sent again', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const edited = await patchResource(id, { indoor: false, surface: 'other' }).expect(200)
      expect(edited.body).toMatchObject({ surface: 'other', surfaceName: 'Tartan', indoor: false })
    })

    it('renames and clears on `other`, and names a court moving there in one request', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const renamed = await patchResource(id, { surfaceName: 'Taraflex' }).expect(200)
      expect(renamed.body.surfaceName).toBe('Taraflex')
      const cleared = await patchResource(id, { surfaceName: null }).expect(200)
      expect(cleared.body).toMatchObject({ surface: 'other', surfaceName: null })
      const clay = await newCourt({ name: 'Kurt 8', surface: 'clay' })
      const named = await patchResource(clay, { surface: 'other', surfaceName: 'Antuka plus' }).expect(200)
      expect(named.body).toMatchObject({ surface: 'other', surfaceName: 'Antuka plus' })
    })

    it.each([
      ['a name sent with a move off `other`', { surface: 'clay', surfaceName: 'x' }],
      ['a name sent with a move to no surface', { surface: null, surfaceName: 'x' }],
    ])('400 SURFACE_NAME_NOT_OTHER for %s, never a raw 23514, and the row stays', async (_name, body) => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      const res = await patchResource(id, body)
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: NAME_NOT_OTHER })
      const row = await resourceRow(id)
      expect({ surface: row.surface, surfaceName: row.surfaceName }).toEqual({
        surface: 'other',
        surfaceName: 'Tartan',
      })
    })

    it('400 SURFACE_NAME_NOT_OTHER for a name alone on a court that is not `other`, null is fine', async () => {
      const id = await newCourt({ surface: 'clay' })
      const res = await patchResource(id, { surfaceName: 'x' })
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: NAME_NOT_OTHER })
      await patchResource(id, { surfaceName: null }).expect(200)
    })

    it('400 for a name of markup or over 40 characters', async () => {
      const id = await newCourt({})
      const markup = await patchResource(id, { surfaceName: '<script>' }).expect(400)
      expect(markup.body).toEqual(invalid(['surfaceName must not contain markup.']))
      const long = await patchResource(id, { surfaceName: 'x'.repeat(41) }).expect(400)
      expect(long.body).toEqual(invalid(['surfaceName must be shorter than or equal to 40 characters']))
    })

    it('audits a changed surface name, old and new', async () => {
      const id = await newCourt({ surfaceName: 'Tartan' })
      await patchResource(id, { surface: 'clay' }).expect(200)
      expect(await lastAudit(id)).toEqual({
        oldValues: { surface: 'other', surfaceName: 'Tartan' },
        newValues: { surface: 'clay', surfaceName: null },
      })
    })
  })

  describe('what reads a surface still reads the enum (decision 9)', () => {
    // The day answer prices its free slots.
    beforeAll(async () => {
      await seedPricing(ctx.db)
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    /** Two squash courts on `other`, differently named, beside the four left on wood. */
    const twoNamedCourts = async (): Promise<[string, string]> => {
      freezeDate(NOW)
      return [await newCourt({ surfaceName: 'Tartan' }), await newCourt({ name: 'Kurt 8', surfaceName: 'Taraflex' })]
    }

    it('`ActivityDto.surfaces` holds `other` once for two named courts', async () => {
      await twoNamedCourts()
      const res = await call('get', activityPath(ACT.squash)).expect(200)
      expect(res.body.surfaces).toEqual(['wood', 'other'])
    })

    it('`GET /booking/day?surface=other` answers both, each with its name', async () => {
      const [tartan, taraflex] = await twoNamedCourts()
      const res = await request(ctx.app.getHttpServer())
        .get(jih(BOOKING_DAY))
        .query({ activityId: ACT.squash, date: MON, surface: 'other' })
        .expect(200)
      expect(
        res.body.resources.map((court: { id: string; surface: string; surfaceName: string }) => [
          court.id,
          court.surface,
          court.surfaceName,
        ]),
      ).toEqual([
        [tartan, 'other', 'Tartan'],
        [taraflex, 'other', 'Taraflex'],
      ])
    })

    it('the slot answer and the reception calendar carry the name', async () => {
      const [tartan] = await twoNamedCourts()
      const slots = await request(ctx.app.getHttpServer())
        .get(jih(BOOKING_SLOTS))
        .query({ activityId: ACT.squash, date: MON, minutes: 60, surface: 'other' })
        .expect(200)
      expect(slots.body.resources[0]).toEqual({
        id: tartan,
        name: 'Kurt 7',
        surface: 'other',
        surfaceName: 'Tartan',
        indoor: true,
      })
      const day = await call('get', `${CALENDAR}/${DAY_PATH}?activityId=${ACT.squash}&date=${MON}`, {
        identity: 'test-reception',
      }).expect(200)
      expect(day.body.resources.find((court: { id: string }) => court.id === tartan)).toMatchObject({
        surface: 'other',
        surfaceName: 'Tartan',
      })
    })
  })

  describe('what reads a sport carries the preset', () => {
    it('`GET /booking/activities` for a guest, `GET /reception/calendar/activities` for reception', async () => {
      await patchActivity(ACT.squash, { sportPreset: 'squash' }).expect(200)
      await patchActivity(ACT.padel, { sportPreset: null }).expect(200)
      const bookingActivities = await request(ctx.app.getHttpServer()).get(jih(BOOKING_ACTIVITIES)).expect(200)
      const presetOf = (body: { id: string; sportPreset: string | null }[], id: string) =>
        body.find((row) => row.id === id)?.sportPreset
      expect(presetOf(bookingActivities.body, ACT.squash)).toBe('squash')
      expect(presetOf(bookingActivities.body, ACT.padel)).toBeNull()
      const calendar = await call('get', `${CALENDAR}/${BOOKING_ACTIVITIES_PATH}`, {
        identity: 'test-reception',
      }).expect(200)
      expect(presetOf(calendar.body, ACT.squash)).toBe('squash')
      expect(presetOf(calendar.body, ACT.padel)).toBeNull()
    })

    it('reception reads the new fields', async () => {
      await patchActivity(ACT.squash, { sportPreset: 'squash' }).expect(200)
      const activity = await call('get', activityPath(ACT.squash), { identity: 'test-reception' }).expect(200)
      expect(activity.body).toMatchObject({ sportPreset: 'squash', racket: true })
    })
  })

  describe('security (design §15)', () => {
    it.each([
      ['post', ACTIVITIES],
      ['patch', activityPath(ACT.squash)],
      ['post', RESOURCES],
      ['patch', resourcePath(RES.squashKurt4)],
    ] as const)('[%s] %s is centre-admin only', async (method, path) => {
      await expectStaffProtected(ctx.app, method, jih(path), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('403 for reception with the new fields in the body, and nothing changes', async () => {
      const { sportPreset } = await activityRow(ACT.squash)
      const preset = await call('patch', activityPath(ACT.squash), {
        identity: 'test-reception',
        body: { sportPreset: 'padel', racket: false },
      }).expect(403)
      expect(preset.body.code).toBe('FORBIDDEN')
      const created = await call('post', ACTIVITIES, {
        identity: 'test-reception',
        body: { name: 'Padel 2', slotMinutes: 30, sportPreset: 'padel' },
      }).expect(403)
      expect(created.body.code).toBe('FORBIDDEN')
      const court = await call('patch', resourcePath(RES.squashKurt4), {
        identity: 'test-reception',
        body: { surface: 'other', surfaceName: 'Tartan' },
      }).expect(403)
      expect(court.body.code).toBe('FORBIDDEN')
      expect((await activityRow(ACT.squash)).sportPreset).toBe(sportPreset)
      expect((await resourceRow(RES.squashKurt4)).surfaceName).toBeNull()
    })

    it('another centre’s row is a 404 (XC-3)', async () => {
      await expectForeignCentre404(ctx.app, 'patch', jih(activityPath(ACT.severTennis)), { sportPreset: 'tennis' })
      await expectForeignCentre404(ctx.app, 'patch', jih(resourcePath(RES.severCourt1)), {
        surface: 'other',
        surfaceName: 'Tartan',
      })
    })
  })
})
