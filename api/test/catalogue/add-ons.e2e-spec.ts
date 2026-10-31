import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ACTIVITIES_PATH, ADD_ONS_PATH, ARCHIVE_PATH, CATALOGUE_TAG, RESTORE_PATH } from '../../src/catalogue/config'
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
const activity = (id: string) => `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}/${id}`
const addOnsOf = (activityId: string) => `${activity(activityId)}/${ADD_ONS_PATH}`
const addOn = (id: string) => `/${CATALOGUE_TAG}/${ADD_ONS_PATH}/${id}`
const archiveOf = (id: string) => `${addOn(id)}/${ARCHIVE_PATH}`
const restoreOf = (id: string) => `${addOn(id)}/${RESTORE_PATH}`
const jih = (path: string) => centreUrl('jih', path)
/** The seed's add-on ids (prisma/seed/catalogue.seed.ts). */
const seededId = (n: number) => `ca7a0000-0000-4000-8000-00000003${String(n).padStart(4, '0')}`

const NAME_TAKEN = {
  statusCode: 409,
  code: 'ADD_ON_NAME_TAKEN',
  message: 'Another add-on of this activity already has this name.',
}
const ARCHIVED_ACTIVITY = {
  statusCode: 409,
  code: 'CATALOGUE_ITEM_ARCHIVED',
  message: 'An archived activity gets no new add-ons.',
}
const ADD_ON_LIMIT_REACHED = {
  statusCode: 409,
  code: 'CATALOGUE_LIMIT_REACHED',
  message: 'The activity already has the maximum number of add-ons.',
}
const ACTIVITY_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The activity was not found.' }

const seeded = (n: number, activityId: string, name: string, priceMinor: number) => ({
  id: seededId(n),
  activityId,
  name,
  priceMinor,
  unit: 'per_booking',
  onlineEnabled: true,
  vatRateBp: null as number | null,
  archivedAt: null as string | null,
})
const RACKET = seeded(1, ACT.squash, 'Zapůjčení rakety', 5000)
const BALLS = seeded(2, ACT.squash, 'Míče', 3000)

/** An add-on has its own VAT rate, so that one of the shared foreign fields is declared here. */
const { vatRateBp: _ownRate, ...FOREIGN_FIELDS } = FOREIGN_FIELD_VALUES
const FOREIGN_ERRORS = FOREIGN_FIELD_ERRORS.filter((error) => !error.includes('vatRateBp'))

const towel = { name: 'Ručník', priceMinor: 3000, unit: 'per_booking', onlineEnabled: false }

const page = (data: object[]) => ({ data, pageSize: 100, pageNumber: 0, pageCount: 1, total: data.length })

describe('AddOnsController', () => {
  const { ctx, call, auditEntries } = catalogueSpec()

  const create = (body: object, activityId: string = ACT.squash) => call('post', addOnsOf(activityId), { body })
  const patch = (id: string, body: object) => call('patch', addOn(id), { body })
  /** `count` plain non-archived Squash add-ons beside the seeded two. */
  const fillAddOns = (count: number) =>
    inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
      tx.addOn.createMany({
        data: Array.from({ length: count }, (_, i) => ({
          centreId: CENTRE_IDS.jih,
          activityId: ACT.squash,
          name: `Doplněk ${String(i)}`,
          priceMinor: 100,
          unit: 'per_booking' as const,
          sortOrder: 10 + i,
        })),
      }),
    )
  /** sever has no add-ons in the seed: one for the XC-3 checks. */
  const severAddOn = async () => {
    const row = await inCentre(ctx.db, CENTRE_IDS.sever, (tx) =>
      tx.addOn.create({
        data: {
          centreId: CENTRE_IDS.sever,
          activityId: ACT.severTennis,
          name: 'Balls',
          priceMinor: 300,
          unit: 'per_booking',
          sortOrder: 0,
        },
      }),
    )
    return row.id
  }

  describe('[GET] /catalogue/activities/:activityId/add-ons', () => {
    it('is reception-readable; another centre’s activity answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'get', jih(addOnsOf(ACT.squash)), { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(ctx.app, 'get', jih(addOnsOf(ACT.severTennis)))
      const unknown = await call('get', addOnsOf(UNKNOWN_ID)).expect(404)
      expect(unknown.body).toEqual(ACTIVITY_NOT_FOUND)
    })

    it('lists the activity’s add-ons in order; archived ones only with includeArchived=true', async () => {
      const res = await call('get', addOnsOf(ACT.squash), { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(page([RACKET, BALLS]))
      const archived = await call('post', archiveOf(RACKET.id)).expect(200)
      expect((await call('get', addOnsOf(ACT.squash)).expect(200)).body).toEqual(page([BALLS]))
      const all = await call('get', `${addOnsOf(ACT.squash)}?includeArchived=true`).expect(200)
      expect(all.body).toEqual(page([{ ...RACKET, archivedAt: archived.body.archivedAt }, BALLS]))
    })

    it('keeps an archived activity’s add-ons readable', async () => {
      await call('post', `${activity(ACT.squash)}/${ARCHIVE_PATH}`).expect(200)
      const res = await call('get', addOnsOf(ACT.squash)).expect(200)
      expect(res.body).toEqual(page([RACKET, BALLS]))
    })
  })

  describe('[POST] /catalogue/activities/:activityId/add-ons', () => {
    it('is centre-admin only; another centre’s activity answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'post', jih(addOnsOf(ACT.squash)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'post', jih(addOnsOf(ACT.severTennis)), towel)
    })

    it('creates the add-on last in its activity and audits it (RES-5: "Jen na recepci")', async () => {
      const res = await create(towel).expect(201)
      expect(res.body).toEqual({
        id: expect.any(String),
        activityId: ACT.squash,
        ...towel,
        vatRateBp: null,
        archivedAt: null,
      })
      const row = await inCentre(ctx.db, CENTRE_IDS.jih, (tx) =>
        tx.addOn.findUniqueOrThrow({ where: { id: res.body.id as string } }),
      )
      expect(row).toMatchObject({ sortOrder: 2, updatedBy: ctx.adminAccountId })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'AddOn',
          entityId: res.body.id,
          oldValues: null,
          newValues: { activityId: ACT.squash, ...towel, sortOrder: 2, vatRateBp: null },
        },
      ])
      const hourly = await create({ ...towel, unit: 'per_hour', priceMinor: 0 }, ACT.padel).expect(201)
      expect(hourly.body).toMatchObject({ unit: 'per_hour', priceMinor: 0 })
    })

    it('keeps one name per activity, case-insensitive; an archived holder frees it (ADD_ON_NAME_TAKEN by model)', async () => {
      const taken = await create({ ...towel, name: 'MÍČE' }).expect(409)
      expect(taken.body).toEqual(NAME_TAKEN)
      expect(await auditEntries()).toEqual([])
      await create({ ...towel, name: 'Míče' }, ACT.tenis).expect(201)
      await call('post', archiveOf(BALLS.id)).expect(200)
      await create({ ...towel, name: 'míče' }).expect(201)
    })

    it('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived activity', async () => {
      await call('post', `${activity(ACT.squash)}/${ARCHIVE_PATH}`).expect(200)
      const res = await create(towel).expect(409)
      expect(res.body).toEqual(ARCHIVED_ACTIVITY)
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED at 30 non-archived add-ons of the activity', async () => {
      await fillAddOns(28)
      const res = await create(towel).expect(409)
      expect(res.body).toEqual(ADD_ON_LIMIT_REACHED)
      await create(towel, ACT.tenis).expect(201)
    })

    it('validates the body and rejects undeclared properties', async () => {
      const empty = await create({}).expect(400)
      expect(empty.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'priceMinor must not be greater than 10000000',
          'priceMinor must not be less than 0',
          'priceMinor must be an integer number',
          'unit must be one of the following values: per_booking, per_hour',
          'onlineEnabled must be a boolean value',
        ]),
      )
      const extra = await create({ ...towel, ...FOREIGN_FIELDS }).expect(400)
      expect(extra.body).toEqual(invalid(FOREIGN_ERRORS))
      const bad = await create({ ...towel, name: 'Ruč\u001bník', priceMinor: 10_000_001, unit: 'per_day' }).expect(400)
      expect(bad.body).toEqual(
        invalid([
          'name must not contain control characters.',
          'priceMinor must not be greater than 10000000',
          'unit must be one of the following values: per_booking, per_hour',
        ]),
      )
      const fraction = await create({ ...towel, priceMinor: 12.5 }).expect(400)
      expect(fraction.body).toEqual(invalid(['priceMinor must be an integer number']))
    })
  })

  describe('[POST] /catalogue/activities/:activityId/add-ons · the VAT rate', () => {
    it('stays on the list’s rate when absent, and stores a curated one', async () => {
      expect((await create(towel).expect(201)).body.vatRateBp).toBeNull()
      const rated = await create({ ...towel, name: 'Sprcha', vatRateBp: 2100 }).expect(201)
      expect(rated.body.vatRateBp).toBe(2100)
    })

    it('answers 400 INVALID_VAT_RATE for a rate of another currency, and 400 for a non-number', async () => {
      const foreign = await create({ ...towel, vatRateBp: 2300 }).expect(400)
      expect(foreign.body.code).toBe('INVALID_VAT_RATE')
      const text = await create({ ...towel, vatRateBp: 'x' }).expect(400)
      expect(text.body).toEqual(invalid(['vatRateBp must be number or null.']))
    })
  })

  describe('[PATCH] /catalogue/add-ons/:addOnId', () => {
    it('is centre-admin only; another centre’s id answers 404 (XC-3)', async () => {
      await expectStaffProtected(ctx.app, 'patch', jih(addOn(BALLS.id)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectForeignCentre404(ctx.app, 'patch', jih(addOn(await severAddOn())), { priceMinor: 400 })
      const unknown = await patch(UNKNOWN_ID, { priceMinor: 400 }).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
    })

    it('saves the request’s keys and audits the changed fields only', async () => {
      const res = await patch(BALLS.id, { priceMinor: 3500, onlineEnabled: false, name: 'Míče' }).expect(200)
      expect(res.body).toEqual({ ...BALLS, priceMinor: 3500, onlineEnabled: false })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: ctx.adminAccountId,
          entityType: 'AddOn',
          entityId: BALLS.id,
          oldValues: { priceMinor: 3000, onlineEnabled: true },
          newValues: { priceMinor: 3500, onlineEnabled: false },
        },
      ])
    })

    it('takes a VAT rate of the centre currency, audits it, and goes back to the list’s rate with null', async () => {
      const res = await patch(BALLS.id, { vatRateBp: 1200 }).expect(200)
      expect(res.body).toEqual({ ...BALLS, vatRateBp: 1200 })
      expect(await auditEntries()).toEqual([
        expect.objectContaining({ oldValues: { vatRateBp: null }, newValues: { vatRateBp: 1200 } }),
      ])
      expect((await patch(BALLS.id, { name: 'Míče' }).expect(200)).body.vatRateBp).toBe(1200)
      expect((await patch(BALLS.id, { vatRateBp: null }).expect(200)).body.vatRateBp).toBeNull()
    })

    it.each([2300, 20.5, -1])('answers 400 INVALID_VAT_RATE for %d at a CZK centre', async (vatRateBp) => {
      const res = await patch(BALLS.id, { vatRateBp }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'INVALID_VAT_RATE',
        message: 'The VAT rate must be one of the rates of the centre currency.',
      })
    })

    it('writes no audit entry for a change to nothing', async () => {
      const res = await patch(BALLS.id, { priceMinor: 3000, unit: 'per_booking' }).expect(200)
      expect(res.body).toEqual(BALLS)
      expect(await auditEntries()).toEqual([])
    })

    it('answers 409 ADD_ON_NAME_TAKEN on a rename to another add-on’s name of the activity', async () => {
      const taken = await patch(BALLS.id, { name: 'zapůjčení rakety' }).expect(409)
      expect(taken.body).toEqual(NAME_TAKEN)
      await patch(BALLS.id, { name: 'Košík míčů' }).expect(200)
    })

    it('validates the body and rejects undeclared properties', async () => {
      const nulls = await patch(BALLS.id, { name: null, priceMinor: -1, onlineEnabled: null }).expect(400)
      expect(nulls.body).toEqual(
        invalid([
          'name must be a string',
          'name must be longer than or equal to 1 characters',
          'priceMinor must not be less than 0',
          'onlineEnabled must be a boolean value',
        ]),
      )
      const extra = await patch(BALLS.id, { ...FOREIGN_FIELDS, activityId: ACT.tenis }).expect(400)
      expect(extra.body).toEqual(invalid([...FOREIGN_ERRORS, 'property activityId should not exist']))
    })
  })

  describe('[POST] /catalogue/add-ons/:addOnId/archive · /restore', () => {
    it('is centre-admin only; another centre’s id answers 404 (XC-3)', async () => {
      for (const url of [archiveOf(BALLS.id), restoreOf(BALLS.id)]) {
        await expectStaffProtected(ctx.app, 'post', jih(url), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      }
      const foreign = await severAddOn()
      await expectForeignCentre404(ctx.app, 'post', jih(archiveOf(foreign)))
      await expectForeignCentre404(ctx.app, 'post', jih(restoreOf(foreign)))
    })

    it('archives and restores idempotently, with one audit entry per change', async () => {
      const archived = await call('post', archiveOf(BALLS.id)).expect(200)
      expect(archived.body).toEqual({ ...BALLS, archivedAt: expect.any(String) })
      expect((await call('post', archiveOf(BALLS.id)).expect(200)).body).toEqual(archived.body)
      expect((await call('post', restoreOf(BALLS.id)).expect(200)).body).toEqual(BALLS)
      await call('post', restoreOf(BALLS.id)).expect(200)

      const archivedAt = archived.body.archivedAt as string
      const entry = (oldValues: object, newValues: object) => ({
        actorAccountId: ctx.adminAccountId,
        entityType: 'AddOn',
        entityId: BALLS.id,
        oldValues,
        newValues,
      })
      expect(await auditEntries()).toEqual([
        entry({ archivedAt: null }, { archivedAt }),
        entry({ archivedAt }, { archivedAt: null }),
      ])
    })

    it('answers 409 CATALOGUE_LIMIT_REACHED on a restore at 30 non-archived add-ons of the activity', async () => {
      await call('post', archiveOf(BALLS.id)).expect(200)
      await fillAddOns(29)
      const res = await call('post', restoreOf(BALLS.id)).expect(409)
      expect(res.body).toEqual(ADD_ON_LIMIT_REACHED)
    })

    it('restores only into a non-archived activity, and not onto a name taken meanwhile', async () => {
      await call('post', archiveOf(BALLS.id)).expect(200)
      await call('post', `${activity(ACT.squash)}/${ARCHIVE_PATH}`).expect(200)
      const archivedParent = await call('post', restoreOf(BALLS.id)).expect(409)
      expect(archivedParent.body).toEqual(ARCHIVED_ACTIVITY)

      await call('post', `${activity(ACT.squash)}/${RESTORE_PATH}`).expect(200)
      await create({ ...towel, name: 'Míče' }).expect(201)
      const taken = await call('post', restoreOf(BALLS.id)).expect(409)
      expect(taken.body).toEqual(NAME_TAKEN)
    })
  })
})
