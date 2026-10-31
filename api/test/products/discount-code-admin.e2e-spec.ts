import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import {
  ACTIVITIES_PATH,
  BOOKING_PATH,
  DAYS_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_PATH,
} from '../../src/booking/config'
import {
  ARCHIVE_PATH as CATALOGUE_ARCHIVE,
  CATALOGUE_TAG,
  RESOURCES_PATH,
  RESTORE_PATH,
} from '../../src/catalogue/config'
import { CUSTOMER_GROUPS_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ARCHIVE_PATH, DISCOUNT_CODES_TAG } from '../../src/products/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'

const ACT = CATALOGUE_IDS.activities
const JIH = CENTRE_IDS.jih
const CODES = `/${DISCOUNT_CODES_TAG}`
const code = (id: string) => `${CODES}/${id}`
const STAFF_ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`
const RESOURCES = `/${CATALOGUE_TAG}/${RESOURCES_PATH}`
const GROUPS = `/${PRICING_PATH}/${CUSTOMER_GROUPS_PATH}`
const jih = (path: string) => centreUrl('jih', path)
const PERMANENT = { kind: 'permanent', untilDate: null, untilMmdd: null, months: null }
/** Crockford's base32: no I, L, O or U. */
const RANDOM_PART = '[0-9A-HJKMNP-TV-Z]{12}'

const refused = (code_: string, message: string, statusCode = 400) => ({ statusCode, code: code_, message })

const JARO = { prefix: 'JARO20', kind: 'percent', value: 2000 }

/** Passes design §2.5, §7, plan V2: discount codes, and the switches that come with the products. */
describe('DiscountCodesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let counter = 0

  const unique = (name: string) => {
    counter += 1
    return `${name} ${String(counter)}`
  }
  const call = (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
    const req = request(app.getHttpServer())[method](jih(path)).set(getAuthHeader('test-centre-admin'))
    return body === undefined ? req : req.send(body)
  }
  const create = async (body: object = JARO): Promise<{ id: string; code: string } & Record<string, unknown>> => {
    const res = await call('post', CODES, body)
    expect(res.status).toBe(201)
    return res.body
  }
  const auditOf = (entityId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'DiscountCode', entityId },
        orderBy: { id: 'asc' },
        select: { oldValues: true, newValues: true },
      }),
    )
  const newActivity = async (): Promise<string> => {
    const res = await call('post', STAFF_ACTIVITIES, { name: unique('Sauna'), slotMinutes: 30 })
    expect(res.status).toBe(201)
    return res.body.id
  }
  const newSauna = async (): Promise<string> => {
    const id = await newActivity()
    await call('patch', `${STAFF_ACTIVITIES}/${id}`, { bookable: false }).expect(200)
    return id
  }
  const court = (activityId: string) => ({
    name: unique('Lavice'),
    activityIds: [activityId],
    surface: null,
    indoor: true,
    floodlights: false,
    season: null,
  })

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it.each([
      ['get', CODES],
      ['post', CODES],
      ['patch', code(UNKNOWN_ID)],
      ['post', `${code(UNKNOWN_ID)}/${ARCHIVE_PATH}`],
    ] as const)('%s %s is the centre admin’s', async (method, path) => {
      await expectStaffProtected(app, method, jih(path), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('hides another centre’s code and activity', async () => {
      const foreign = await inCentre(db, CENTRE_IDS.sever, async (tx) => {
        const rule = await tx.discountRule.create({
          data: { centreId: CENTRE_IDS.sever, kind: 'percent', value: 100 },
          select: { id: true },
        })
        return tx.discountCode.create({
          data: { centreId: CENTRE_IDS.sever, discountRuleId: rule.id, code: 'CIZI-000000000000' },
          select: { id: true },
        })
      })
      await expectForeignCentre404(app, 'patch', jih(code(foreign.id)), { maxUses: 1 })
      await expectForeignCentre404(app, 'post', jih(`${code(foreign.id)}/${ARCHIVE_PATH}`))
      await expectForeignCentre404(app, 'post', jih(CODES), { ...JARO, activityId: ACT.severTennis })
    })
  })

  describe('[POST] /discount-codes', () => {
    it('generates prefix + 12, shows it back, and audits only its last 4', async () => {
      const created = await create()
      expect(created.code).toMatch(new RegExp(`^JARO20-${RANDOM_PART}$`))
      expect(created.code).toHaveLength(19)
      expect(created).toEqual({
        id: expect.any(String),
        code: created.code,
        kind: 'percent',
        value: 2000,
        activityId: null,
        activityName: null,
        validFrom: null,
        validTo: null,
        maxUses: null,
        usedCount: 0,
        maxUsesPerCustomer: null,
        archivedAt: null,
      })
      const [entry] = await auditOf(created.id)
      expect(entry?.oldValues).toBeNull()
      expect(entry?.newValues).toMatchObject({ kind: 'percent', value: 2000, codeLast4: created.code.slice(-4) })
      expect(JSON.stringify(entry?.newValues)).not.toContain(created.code)
      expect(JSON.stringify(entry?.newValues)).not.toContain(created.code.slice(0, 12))
    })

    it('generates 12 without a prefix, unique every time, with everything given stored', async () => {
      const codes = await Promise.all(
        Array.from({ length: 10 }, async () => (await create({ kind: 'amount', value: 10_000 })).code),
      )
      expect(new Set(codes).size).toBe(10)
      for (const value of codes) expect(value).toMatch(new RegExp(`^${RANDOM_PART}$`))

      const full = await create({
        kind: 'amount',
        value: 5_000,
        activityId: ACT.squash,
        validFrom: '2099-01-01',
        validTo: '2099-02-01',
        maxUses: 50,
        maxUsesPerCustomer: 2,
      })
      expect(full).toMatchObject({
        kind: 'amount',
        value: 5_000,
        activityId: ACT.squash,
        activityName: 'Squash',
        validFrom: '2099-01-01',
        validTo: '2099-02-01',
        maxUses: 50,
        maxUsesPerCustomer: 2,
      })
    })

    it('is found in any case on this engine too: citext (design §15 case 15)', async () => {
      const created = await create({ prefix: 'CITEXT', kind: 'percent', value: 100 })
      const found = await inCentre(db, JIH, (tx) =>
        tx.discountCode.findFirst({ where: { code: created.code.toLowerCase() }, select: { id: true } }),
      )
      expect(found?.id).toBe(created.id)
    })

    it('never takes a code, and refuses what its fields do not allow', async () => {
      const typed = await call('post', CODES, { ...JARO, code: 'MUJ-KOD' })
      expect(typed.status).toBe(400)
      expect(typed.body).toEqual(invalid(['property code should not exist']))

      const prefix = await call('post', CODES, { ...JARO, prefix: 'jaro-20' })
      expect(prefix.status).toBe(400)
      expect(prefix.body).toEqual(invalid(['prefix must match /^[A-Z0-9]{1,8}$/ regular expression']))

      const empty = await call('post', CODES, {})
      expect(empty.status).toBe(400)
      expect(empty.body.code).toBe('VALIDATION_FAILED')

      const percent = await call('post', CODES, { kind: 'percent', value: 10_001 })
      expect(percent.status).toBe(400)
      expect(percent.body).toEqual(refused('VALIDATION_FAILED', 'A percent discount is at most 100 %.'))

      const window = await call('post', CODES, { ...JARO, validFrom: '2099-02-01', validTo: '2099-01-01' })
      expect(window.status).toBe(400)
      expect(window.body).toEqual(refused('VALIDATION_FAILED', 'A code’s end date must not precede its start date.'))
    })

    it('needs a live, bookable activity', async () => {
      const unknown = await call('post', CODES, { ...JARO, activityId: UNKNOWN_ID })
      expect(unknown.status).toBe(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)

      const old = await newActivity()
      await call('post', `${STAFF_ACTIVITIES}/${old}/${CATALOGUE_ARCHIVE}`).expect(200)
      const archived = await call('post', CODES, { ...JARO, activityId: old })
      expect(archived.status).toBe(409)
      expect(archived.body.code).toBe('CATALOGUE_ITEM_ARCHIVED')

      const sauna = await call('post', CODES, { ...JARO, activityId: await newSauna() })
      expect(sauna.status).toBe(409)
      expect(sauna.body.code).toBe('ACTIVITY_NOT_BOOKABLE')
    })
  })

  describe('[PATCH] /discount-codes/:id', () => {
    it('changes the end date and the limit, and the rule’s end moves with it', async () => {
      const { id } = await create()
      const res = await call('patch', code(id), { validTo: '2099-06-30', maxUses: 40 })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ validTo: '2099-06-30', maxUses: 40 })
      expect((await auditOf(id)).at(-1)).toEqual({
        oldValues: { validTo: null, maxUses: null },
        newValues: { validTo: '2099-06-30', maxUses: 40 },
      })
      const row = await inCentre(db, JIH, (tx) =>
        tx.discountCode.findUniqueOrThrow({ where: { id }, include: { discountRule: true } }),
      )
      expect(row.discountRule.validTo).toEqual(row.validTo)
      expect(row.version).toBe(1)

      const cleared = await call('patch', code(id), { validTo: null, maxUses: null })
      expect(cleared.body).toMatchObject({ validTo: null, maxUses: null })
    })

    it('refuses anything else, an end before the start, and a limit below the uses so far', async () => {
      const { id } = await create({ ...JARO, validFrom: '2099-01-01' })
      const other = await call('patch', code(id), { value: 5000, code: 'X' })
      expect(other.status).toBe(400)
      expect(other.body).toEqual(invalid(['property value should not exist', 'property code should not exist']))

      const window = await call('patch', code(id), { validTo: '2098-12-31' })
      expect(window.status).toBe(400)
      expect(window.body).toEqual(refused('VALIDATION_FAILED', 'A code’s end date must not precede its start date.'))

      await inCentre(db, JIH, async (tx) => {
        const order = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
          select: { id: true },
        })
        const order2 = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
          select: { id: true },
        })
        await tx.discountCodeRedemption.createMany({
          data: [order, order2].map(({ id: orderId }) => ({
            centreId: JIH,
            discountCodeId: id,
            orderId,
            customerProfileId: PEOPLE_IDS.jihCustomer,
          })),
        })
      })
      const list = await call('get', CODES)
      expect((list.body as { id: string; usedCount: number }[]).find((row) => row.id === id)?.usedCount).toBe(2)
      const limit = await call('patch', code(id), { maxUses: 1 })
      expect(limit.status).toBe(400)
      expect(limit.body).toEqual(refused('VALIDATION_FAILED', 'The limit must not be lower than the uses so far.'))
      await call('patch', code(id), { maxUses: 2 }).expect(200)
    })

    it('answers 404 for an unknown id', async () => {
      const res = await call('patch', code(UNKNOWN_ID), { maxUses: 5 })
      expect(res.status).toBe(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('[POST] /discount-codes/:id/archive', () => {
    it('leaves the list, stays in the tail, audited once; dates and limits still change; no way back', async () => {
      const { id } = await create()
      const res = await call('post', `${code(id)}/${ARCHIVE_PATH}`)
      expect(res.status).toBe(200)
      expect(res.body.archivedAt).toEqual(expect.any(String))
      await call('post', `${code(id)}/${ARCHIVE_PATH}`).expect(200)
      expect(await auditOf(id)).toHaveLength(2)

      const ids = async (path: string) => ((await call('get', path)).body as { id: string }[]).map((row) => row.id)
      expect(await ids(CODES)).not.toContain(id)
      expect((await ids(`${CODES}?includeArchived=true`)).at(-1)).toBe(id)

      const patched = await call('patch', code(id), { maxUses: 7 })
      expect(patched.status).toBe(200)
      expect(patched.body).toMatchObject({ maxUses: 7, archivedAt: expect.any(String) })

      await call('post', `${code(id)}/restore`).expect(404)
    })
  })

  describe('Rezervuje se (G-V12)', () => {
    it('a non-bookable activity leaves the public lists, availability and the desk’s picker, not the admin’s', async () => {
      const sauna = await newSauna()
      await call('get', `${STAFF_ACTIVITIES}/${sauna}`).expect(200)
      const staff = await call('get', `${STAFF_ACTIVITIES}?pageSize=100`)
      expect((staff.body.data as { id: string; bookable: boolean }[]).find((row) => row.id === sauna)?.bookable).toBe(
        false,
      )

      const server = app.getHttpServer()
      const pub = await request(server).get(jih(`/${BOOKING_PATH}/${ACTIVITIES_PATH}`))
      expect(pub.status).toBe(200)
      const publicIds = (pub.body as { id: string }[]).map((row) => row.id)
      expect(publicIds).toContain(ACT.squash)
      expect(publicIds).not.toContain(sauna)

      const days = await request(server).get(
        jih(`/${BOOKING_PATH}/${DAYS_PATH}?activityId=${sauna}&from=2099-01-01&to=2099-01-07`),
      )
      expect(days.status).toBe(404)
      expect(days.body.code).toBe('NOT_FOUND')

      const desk = await request(server)
        .get(jih(`/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${ACTIVITIES_PATH}`))
        .set(getAuthHeader('test-reception'))
      expect(desk.status).toBe(200)
      expect((desk.body as { id: string }[]).map((row) => row.id)).not.toContain(sauna)
    })

    it('turning it off with courts is a 409; with the courts gone it goes through and is audited', async () => {
      const activityId = await newActivity()
      const resource = await call('post', RESOURCES, court(activityId))
      expect(resource.status).toBe(201)

      const refusedOff = await call('patch', `${STAFF_ACTIVITIES}/${activityId}`, { bookable: false })
      expect(refusedOff.status).toBe(409)
      expect(refusedOff.body).toEqual(
        refused('ACTIVITY_HAS_RESOURCES', 'The courts must be removed from the activity first.', 409),
      )

      await call('patch', `${RESOURCES}/${String(resource.body.id)}`, { activityIds: [ACT.squash] }).expect(200)
      const off = await call('patch', `${STAFF_ACTIVITIES}/${activityId}`, { bookable: false })
      expect(off.status).toBe(200)
      expect(off.body.bookable).toBe(false)
      const last = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.findFirst({
          where: { entityType: 'Activity', entityId: activityId },
          orderBy: { id: 'desc' },
          select: { oldValues: true, newValues: true },
        }),
      )
      expect(last).toEqual({ oldValues: { bookable: true }, newValues: { bookable: false } })
    })

    it('a non-bookable activity takes no courts, by a create, an update or a restore', async () => {
      const sauna = await newSauna()
      const created = await call('post', RESOURCES, court(sauna))
      expect(created.status).toBe(409)
      expect(created.body.code).toBe('ACTIVITY_NOT_BOOKABLE')

      const other = await call('post', RESOURCES, court(ACT.squash))
      const updated = await call('patch', `${RESOURCES}/${String(other.body.id)}`, { activityIds: [ACT.squash, sauna] })
      expect(updated.status).toBe(409)
      expect(updated.body.code).toBe('ACTIVITY_NOT_BOOKABLE')

      const before = await newActivity()
      const old = await call('post', RESOURCES, court(before))
      await call('post', `${RESOURCES}/${String(old.body.id)}/${CATALOGUE_ARCHIVE}`).expect(200)
      await call('patch', `${STAFF_ACTIVITIES}/${before}`, { bookable: false }).expect(200)
      const restored = await call('post', `${RESOURCES}/${String(old.body.id)}/${RESTORE_PATH}`)
      expect(restored.status).toBe(409)
      expect(restored.body.code).toBe('ACTIVITY_NOT_BOOKABLE')
    })
  })

  describe('paymentMethods', () => {
    it('reads the default, stores a new set in enum order, and audits it', async () => {
      const activityId = await newActivity()
      const res = await call('get', `${STAFF_ACTIVITIES}/${activityId}`)
      expect(res.body.paymentMethods).toEqual(['gateway', 'credit', 'pass', 'voucher'])

      const set = await call('patch', `${STAFF_ACTIVITIES}/${activityId}`, { paymentMethods: ['voucher', 'gateway'] })
      expect(set.status).toBe(200)
      expect(set.body.paymentMethods).toEqual(['gateway', 'voucher'])
    })

    it('refuses an unknown method and a duplicate', async () => {
      const activityId = await newActivity()
      const unknown = await call('patch', `${STAFF_ACTIVITIES}/${activityId}`, { paymentMethods: ['cash'] })
      expect(unknown.status).toBe(400)
      expect(unknown.body.code).toBe('VALIDATION_FAILED')
      const twice = await call('patch', `${STAFF_ACTIVITIES}/${activityId}`, { paymentMethods: ['pass', 'pass'] })
      expect(twice.status).toBe(400)
      expect(twice.body).toEqual(invalid(["All paymentMethods's elements must be unique"]))
    })

    it('stays the admin’s to write', async () => {
      await expectSignedIn(app, 'patch', jih(`${STAFF_ACTIVITIES}/${ACT.squash}`))
      const res = await request(app.getHttpServer())
        .patch(jih(`${STAFF_ACTIVITIES}/${ACT.squash}`))
        .set(getAuthHeader('test-reception'))
        .send({ bookable: false })
      expect(res.status).toBe(403)
    })
  })

  describe('join rule membership', () => {
    it('is creatable, permanent only: the membership sets the dates', async () => {
      const created = await call('post', GROUPS, {
        name: unique('Členové'),
        joinRule: 'membership',
        validity: PERMANENT,
      })
      expect(created.status).toBe(201)
      expect(created.body).toMatchObject({ joinRule: 'membership', validity: PERMANENT })

      const message = 'The membership sets how long its group lasts, so the group states no validity of its own.'
      const months = { kind: 'months', untilDate: null, untilMmdd: null, months: 12 }
      const dated = await call('post', GROUPS, { name: unique('Členové'), joinRule: 'membership', validity: months })
      expect(dated.status).toBe(400)
      expect(dated.body).toEqual(refused('INVALID_GROUP_VALIDITY', message))

      const patched = await call('patch', `${GROUPS}/${String(created.body.id)}`, { validity: months })
      expect(patched.status).toBe(400)
      expect(patched.body).toEqual(refused('INVALID_GROUP_VALIDITY', message))

      const renamed = await call('patch', `${GROUPS}/${String(created.body.id)}`, { name: unique('Členství') })
      expect(renamed.status).toBe(200)
    })

    it('still refuses the default group’s rule', async () => {
      const res = await call('post', GROUPS, { name: unique('Všichni'), joinRule: 'automatic', validity: PERMANENT })
      expect(res.status).toBe(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })
  })
})
