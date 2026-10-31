import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { GroupJoinRule, PriceListStatus } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { ARCHIVE_PATH, PRICE_LISTS_PATH, PRICING_PATH, PUBLISH_PATH } from '../../src/pricing/config'
import { PriceListsService } from '../../src/pricing/price-lists/price-lists.service'
import { PricingScope } from '../../src/pricing/pricing-scope'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { jihAuditEntries } from '../utils/site.utils'

type Method = 'get' | 'post' | 'put' | 'delete'

const ACT = CATALOGUE_IDS.activities
const LISTS = `/${PRICING_PATH}/${PRICE_LISTS_PATH}`
const list = (id: string) => `${LISTS}/${id}`
const publishOf = (id: string) => `${list(id)}/${PUBLISH_PATH}`
const archiveOf = (id: string) => `${list(id)}/${ARCHIVE_PATH}`
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const JIH_TZ = 'Europe/Prague'
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]

const RECORD_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' }
const invalid = (details: string[]) => ({
  statusCode: 400,
  code: 'VALIDATION_FAILED',
  message: 'The request is invalid.',
  details,
})
const error = (statusCode: number, code: string, message: string, details?: string[]) => ({
  statusCode,
  code,
  message,
  ...(details === undefined ? {} : { details }),
})
const PUBLISHED = error(409, 'PRICE_LIST_PUBLISHED', 'A published or archived price list cannot be changed.')
const SUPERSEDED = error(
  409,
  'PRICE_LIST_SUPERSEDED',
  'Only a published price list of the same activity that has no published successor can be superseded.',
)
const OVERLAP_MESSAGE = 'Another published price list of this activity with the same filter covers some of these dates.'
const overlapError = (priceListId?: string) =>
  error(409, 'PRICE_LIST_OVERLAP', OVERLAP_MESSAGE, priceListId === undefined ? undefined : [priceListId])
const ENDS_EARLY_MESSAGE =
  'A superseding price list must run at least as long as the list it replaces; make a separate list for a temporary price.'
const INCOMPLETE_MESSAGE = 'A price list needs at least one row, and every row needs a price for the default group.'
const BAND_MESSAGE =
  'Every row needs ascending distinct weekdays or public holidays, and a band of whole quarter-hours that starts before it ends.'
const SURCHARGE_MESSAGE =
  'Every surcharge needs ascending distinct weekdays or public holidays, and a window of whole quarter-hours that starts before it ends.'

/** The pre-check, which the race test makes miss so the exclusion constraint answers. */
interface OverlapCheck {
  overlaps(...args: unknown[]): Promise<string | null>
}

/** The service's own lookups: the lock test asserts none runs before the lock. */
interface ReadSteps {
  findList(...args: unknown[]): Promise<unknown>
  findActivity(...args: unknown[]): Promise<unknown>
}

interface Cell {
  groupId: string
  amountMinor: number
}
interface Row {
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  cells: Cell[]
}

const row = (
  weekdays: number[],
  startMinute: number,
  endMinute: number,
  cells: Cell[],
  publicHoliday = false,
): Row => ({
  weekdays,
  publicHoliday,
  startMinute,
  endMinute,
  cells,
})

const surcharge = (overrides: object = {}) => ({
  name: 'Osvětlení',
  amountMinor: 5000,
  unit: 'per_hour',
  weekdays: EVERY_DAY,
  publicHoliday: false,
  fromMinute: 1140,
  toMinute: 1320,
  appliesIndoor: null,
  appliesFloodlit: true,
  appliesSurface: null,
  ...overrides,
})

/** Pricing design §2.3–§2.5, §4, §5, §9 T4 and §9.1: price lists and their draft → publish → supersede lifecycle. */
describe('PriceListsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let defaultGroupId: string
  let today: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
    defaultGroupId = await defaultGroupIdOf(db, CENTRE_IDS.jih)
  })

  /** Back to the seed: lists a test created go with their grids (seeded ids start `9c1c0000-`), the rest re-seeded. */
  beforeEach(async () => {
    today = todayIn(JIH_TZ)
    for (const centreId of [CENTRE_IDS.jih, CENTRE_IDS.sever]) {
      await inCentre(db, centreId, async (tx) => {
        await tx.$executeRaw`UPDATE pricing_price_list SET supersedes_id = NULL WHERE id::text NOT LIKE '9c1c0000-%'`
        await tx.$executeRaw`DELETE FROM pricing_price_cell c USING pricing_price_row r
          WHERE c.price_row_id = r.id AND r.price_list_id::text NOT LIKE '9c1c0000-%'`
        await tx.$executeRaw`DELETE FROM pricing_price_row WHERE price_list_id::text NOT LIKE '9c1c0000-%'`
        await tx.$executeRaw`DELETE FROM pricing_surcharge WHERE price_list_id::text NOT LIKE '9c1c0000-%'`
        await tx.$executeRaw`DELETE FROM pricing_price_list WHERE id::text NOT LIKE '9c1c0000-%'`
      })
    }
    await seedCatalogue(db)
    await seedPricing(db)
    await inCentre(db, CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  /** A request at `slug` (jih) as `identity` (the centre admin), with an optional JSON body. */
  const call = (method: Method, path: string, opts: { body?: object; identity?: TestUsername; slug?: string } = {}) => {
    const { identity = 'test-centre-admin', slug = 'jih' } = opts
    const req = request(app.getHttpServer())[method](centreUrl(slug, path)).set(getAuthHeader(identity))
    return opts.body === undefined ? req : req.send(opts.body)
  }
  const jih = (path: string) => centreUrl('jih', path)

  /** A Badminton list at 300 Kč/h, Po–Ne 7–22, from today, open-ended (§9 T4 evidence). */
  const save = (overrides: object = {}) => ({
    name: 'Badminton 2026/27',
    validFrom: today,
    validTo: null,
    unit: 'per_hour',
    vatRateBp: 2100,
    surfaceFilter: null,
    indoorFilter: null,
    rows: [row(EVERY_DAY, 420, 1320, [{ groupId: defaultGroupId, amountMinor: 30000 }])],
    surcharges: [],
    ...overrides,
  })
  const createBody = (overrides: object = {}) => ({ activityId: ACT.badminton, supersedesId: null, ...save(overrides) })
  const create = (overrides: object = {}) => call('post', LISTS, { body: createBody(overrides) })
  const createId = async (overrides: object = {}): Promise<string> => {
    const res = await create(overrides).expect(201)
    return res.body.id as string
  }
  const publishedId = async (overrides: object = {}): Promise<string> => {
    const id = await createId(overrides)
    await call('post', publishOf(id)).expect(200)
    return id
  }
  const stored = (id: string) =>
    inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.priceList.findUniqueOrThrow({
        where: { id },
        include: { rows: { include: { cells: true } }, surcharges: true },
      }),
    )
  const audits = async () =>
    (await jihAuditEntries(db)).map(({ actorAccountId, entityType, entityId, oldValues, newValues }) => ({
      actorAccountId,
      entityType,
      entityId,
      oldValues,
      newValues,
    }))
  const entry = (entityId: string, oldValues: object | null, newValues: object | null) => ({
    actorAccountId: adminAccountId,
    entityType: 'PriceList',
    entityId,
    oldValues,
    newValues,
  })
  /** The response of a list as created from `save(overrides)`. */
  const dto = (id: string, overrides: object = {}) => {
    const body = save(overrides)
    return {
      id,
      activityId: ACT.badminton,
      status: 'draft',
      supersedesId: null,
      supersededById: null,
      ...body,
      rows: body.rows.map((r) => ({ id: expect.any(String), ...r })),
    }
  }
  /** The audited values of a list as created from `save(overrides)`. */
  const audited = (overrides: object = {}, supersedesId: string | null = null) => ({
    activityId: ACT.badminton,
    supersedesId,
    ...save(overrides),
  })
  const skipPreCheck = () =>
    jest.spyOn(app.get<PriceListsService, OverlapCheck>(PriceListsService), 'overlaps').mockResolvedValue(null)

  describe('security (§9.1)', () => {
    it('reads are reception, writes centre-admin only: 401, 404 for a customer and a platform admin, 403', async () => {
      const one = jih(list(UNKNOWN_ID))
      await expectStaffProtected(app, 'get', jih(`${LISTS}?activityId=${ACT.squash}`), {
        minRole: StaffRoleEnum.RECEPTION,
      })
      await expectStaffProtected(app, 'get', one, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', jih(LISTS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'put', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'post', jih(publishOf(UNKNOWN_ID)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'post', jih(archiveOf(UNKNOWN_ID)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await expectStaffProtected(app, 'delete', one, { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const squash = await call('get', list(PRICING_IDS.priceLists.squash), { identity: 'test-reception' }).expect(200)
      expect(squash.body.id).toBe(PRICING_IDS.priceLists.squash)
      expect(await audits()).toEqual([])
    })

    it("answers 404 for another centre's list, activity, group or predecessor (XC-3), and to foreign-centre staff", async () => {
      const sever = PRICING_IDS.priceLists.severTennis
      const severDefault = await defaultGroupIdOf(db, CENTRE_IDS.sever)
      await expectForeignCentre404(app, 'get', jih(list(sever)))
      await expectForeignCentre404(app, 'get', jih(`${LISTS}?activityId=${ACT.severTennis}`))
      await expectForeignCentre404(app, 'put', jih(list(sever)), save())
      await expectForeignCentre404(app, 'post', jih(publishOf(sever)))
      await expectForeignCentre404(app, 'post', jih(archiveOf(sever)))
      await expectForeignCentre404(app, 'delete', jih(list(sever)))
      await expectForeignCentre404(app, 'post', jih(LISTS), createBody({ activityId: ACT.severTennis }))
      await expectForeignCentre404(app, 'post', jih(LISTS), { ...createBody(), activityId: ACT.severTennis })
      await expectForeignCentre404(app, 'post', jih(LISTS), { ...createBody(), supersedesId: sever })
      await expectForeignCentre404(
        app,
        'post',
        jih(LISTS),
        createBody({ rows: [row(EVERY_DAY, 420, 1320, [{ groupId: severDefault, amountMinor: 100 }])] }),
      )
      const res = await call('get', list(PRICING_IDS.priceLists.squash), { identity: 'test-sever-admin' }).expect(404)
      expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
      const severList = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.priceList.findUniqueOrThrow({ where: { id: sever } }),
      )
      expect(severList.status).toBe(PriceListStatus.published)
      expect(await audits()).toEqual([])
    })

    it('rejects undeclared properties: ids, status, archivedAt and the activity or predecessor on a replace', async () => {
      const res = await call('post', LISTS, {
        body: { ...createBody(), id: UNKNOWN_ID, centreId: CENTRE_IDS.jih, status: 'published', archivedAt: null },
      }).expect(400)
      expect(res.body).toEqual(
        invalid([
          'property id should not exist',
          'property centreId should not exist',
          'property status should not exist',
          'property archivedAt should not exist',
        ]),
      )
      const id = await createId()
      const put = await call('put', list(id), {
        body: { ...save(), activityId: ACT.squash, supersedesId: null },
      }).expect(400)
      expect(put.body).toEqual(
        invalid(['property activityId should not exist', 'property supersedesId should not exist']),
      )
      const cell = await call('post', LISTS, {
        body: createBody({
          rows: [
            {
              ...row(EVERY_DAY, 420, 1320, []),
              cells: [{ groupId: defaultGroupId, amountMinor: 100, priceMinor: 1 }],
              id: 1,
            },
          ],
        }),
      }).expect(400)
      expect(cell.body).toEqual(
        invalid(['rows.0.property id should not exist', 'rows.0.cells.0.property priceMinor should not exist']),
      )
      expect(await audits()).toHaveLength(1)
    })

    it('answers 400 for an empty body and for out-of-range money, minutes, dates and control characters', async () => {
      const empty = await call('post', LISTS, { body: {} }).expect(400)
      expect(empty.body).toEqual(invalid(EMPTY_BODY_ERRORS))
      const bad = await call('post', LISTS, {
        body: createBody({
          name: 'Bad\u0000name',
          validFrom: '2026-02-30',
          vatRateBp: 10001,
          rows: [row([0, 8], -15, 1455, [{ groupId: defaultGroupId, amountMinor: 10_000_001 }])],
          surcharges: [surcharge({ amountMinor: -1, publicHoliday: 'yes', fromMinute: 1440, appliesSurface: 'ice' })],
        }),
      }).expect(400)
      expect(bad.body).toEqual(invalid(OUT_OF_RANGE_ERRORS))
    })

    it('every write locks the configuration first, before any read that decides it; reads take no lock', async () => {
      const scope = app.get(PricingScope)
      const service = app.get<PriceListsService, ReadSteps>(PriceListsService)
      const steps: string[] = []
      const lock = scope.lock.bind(scope)
      jest.spyOn(scope, 'lock').mockImplementation(async () => {
        steps.push('lock')
        await lock()
      })
      for (const read of ['findList', 'findActivity'] as const) {
        const original = service[read].bind(service)
        jest.spyOn(service, read).mockImplementation((...args: unknown[]) => {
          steps.push('read')
          return original(...args)
        })
      }
      const firstStep = async (write: () => Promise<unknown>) => {
        steps.length = 0
        await write()
        return steps[0]
      }
      let id = ''
      expect(
        await firstStep(async () => {
          id = await createId()
        }),
      ).toBe('lock')
      expect(await firstStep(() => call('put', list(id), { body: save({ name: 'Badminton' }) }).expect(200))).toBe(
        'lock',
      )
      expect(await firstStep(() => call('post', publishOf(id)).expect(200))).toBe('lock')
      expect(await firstStep(() => call('post', archiveOf(id)).expect(200))).toBe('lock')
      const draft = await createId()
      expect(await firstStep(() => call('delete', list(draft)).expect(204))).toBe('lock')
      steps.length = 0
      await call('get', `${LISTS}?activityId=${ACT.badminton}`).expect(200)
      await call('get', list(id)).expect(200)
      expect(steps.filter((step) => step === 'lock')).toEqual([])
    })
  })

  describe('[POST] /pricing/price-lists', () => {
    it('creates a draft with its grid and audits it whole (XC-27: imports land as drafts)', async () => {
      const overrides = { surcharges: [surcharge()] }
      const res = await create(overrides).expect(201)
      expect(res.body).toEqual({
        ...dto(res.body.id as string, overrides),
        surcharges: [{ id: expect.any(Number), ...surcharge() }],
      })
      const row0 = await stored(res.body.id as string)
      expect(row0).toMatchObject({ status: PriceListStatus.draft, updatedBy: adminAccountId })
      expect(await audits()).toEqual([entry(res.body.id as string, null, audited(overrides))])
    })

    it('answers rows in day-set order (weekdays, then public holidays) with cells by group', async () => {
      const studenti = PRICING_IDS.groups.studenti
      const cells = [
        { groupId: studenti, amountMinor: 22000 },
        { groupId: defaultGroupId, amountMinor: 30000 },
      ]
      const sortedCells = [...cells].sort((a, b) => a.groupId.localeCompare(b.groupId))
      const holiday = row([], 0, 1440, [{ groupId: defaultGroupId, amountMinor: 40000 }], true)
      const weekend = row([6, 7], 480, 1320, cells)
      const lateWeekdays = row([1, 2, 3, 4, 5], 900, 1320, cells)
      const earlyWeekdays = row([1, 2, 3, 4, 5], 420, 900, cells)
      const id = await createId({ rows: [holiday, weekend, lateWeekdays, earlyWeekdays] })
      const res = await call('get', list(id), { identity: 'test-reception' }).expect(200)
      expect(res.body.rows).toEqual(
        [earlyWeekdays, lateWeekdays, weekend]
          .map((r) => ({ id: expect.any(String), ...r, cells: sortedCells }))
          .concat([{ id: expect.any(String), ...holiday }]),
      )
    })

    it('a draft may be empty, past or overlapping: those are publish rules', async () => {
      await publishedId()
      const id = await createId({ rows: [], validFrom: '2026-01-01', validTo: '2026-01-31' })
      expect((await stored(id)).status).toBe(PriceListStatus.draft)
    })

    it('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived activity and 404 for an unknown one', async () => {
      await call('post', `/catalogue/activities/${ACT.badminton}/archive`).expect(200)
      const res = await create().expect(409)
      expect(res.body).toEqual(
        error(409, 'CATALOGUE_ITEM_ARCHIVED', 'An archived activity gets no price list changes.'),
      )
      const unknown = await call('post', LISTS, { body: { ...createBody(), activityId: UNKNOWN_ID } }).expect(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)
    })

    it('answers 409 PRICING_LIMIT_REACHED for a 31st non-archived list of the activity', async () => {
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.priceList.createMany({
          data: Array.from({ length: 30 }, (_, i) => ({
            centreId: CENTRE_IDS.jih,
            activityId: ACT.badminton,
            name: `Koncept ${String(i)}`,
            validFrom: fromLocalDate(today),
            unit: 'per_hour' as const,
            vatRateBp: 2100,
          })),
        }),
      )
      const res = await create().expect(409)
      expect(res.body).toEqual(
        error(409, 'PRICING_LIMIT_REACHED', 'The activity already has the maximum number of price lists.'),
      )
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.priceList.updateMany({ where: { name: 'Koncept 0' }, data: { status: PriceListStatus.archived } }),
      )
      await create().expect(201)
    })

    it('caps a list at 60 rows and 20 surcharges (400)', async () => {
      const rows = Array.from({ length: 61 }, (_, i) =>
        row([1], i * 15, i * 15 + 15, [{ groupId: defaultGroupId, amountMinor: 100 }]),
      )
      const res = await create({ rows, surcharges: Array.from({ length: 21 }, () => surcharge()) }).expect(400)
      expect(res.body).toEqual(
        invalid(['rows must contain no more than 60 elements', 'surcharges must contain no more than 20 elements']),
      )
      await create({ rows: rows.slice(0, 60), surcharges: Array.from({ length: 20 }, () => surcharge()) }).expect(201)
    })
  })

  describe('body rules (§2.3, §2.4)', () => {
    it.each([
      ['a band that ends before it starts', row([1], 600, 540, [])],
      ['a band off the quarter-hour', row([1], 600, 670, [])],
      ['repeated weekdays (the CHECK accepts {1,1})', row([1, 1], 420, 600, [])],
      ['weekdays out of order', row([3, 1], 420, 600, [])],
      ['no weekday and no public holiday', row([], 420, 600, [])],
    ])('answers 400 INVALID_PRICE_BAND for %s', async (_case, bad) => {
      const ok = row([2], 420, 600, [])
      const res = await create({ rows: [ok, bad] }).expect(400)
      expect(res.body).toEqual(error(400, 'INVALID_PRICE_BAND', BAND_MESSAGE, ['1']))
      expect(await audits()).toEqual([])
    })

    it.each([
      ['on a shared weekday', row([1, 2, 3, 4, 5], 420, 900, []), row([5, 6], 840, 960, [])],
      ['on public holidays', row([], 0, 720, [], true), row([7], 600, 780, [], true)],
    ])('answers 400 PRICE_ROWS_OVERLAP for bands overlapping %s', async (_case, first, second) => {
      const res = await create({ rows: [first, row([6], 0, 60, []), second] }).expect(400)
      expect(res.body).toEqual(
        error(400, 'PRICE_ROWS_OVERLAP', 'Two rows of the price list overlap on the same day.', ['0', '2']),
      )
    })

    it('accepts adjacent bands, gaps, and equal bands on other days', async () => {
      await create({
        rows: [
          row([1, 2, 3, 4, 5], 420, 900, []),
          row([1, 2, 3, 4, 5], 900, 1320, []),
          row([6, 7], 420, 900, []),
          row([], 420, 900, [], true),
        ],
      }).expect(201)
    })

    it('answers 400 INVALID_TIME_WINDOW for a list ending before it starts and for a bad surcharge window', async () => {
      const window = await create({ validFrom: addDays(today, 5), validTo: addDays(today, 4) }).expect(400)
      expect(window.body).toEqual(
        error(400, 'INVALID_TIME_WINDOW', 'The price list must end on or after the day it starts.'),
      )
      await create({ validFrom: addDays(today, 5), validTo: addDays(today, 5) }).expect(201)
      for (const bad of [
        { fromMinute: 1320, toMinute: 1140 },
        { fromMinute: 1145 },
        { toMinute: 1310 },
        { weekdays: [2, 2] },
        { weekdays: [5, 1] },
        { weekdays: [] },
      ]) {
        const res = await create({ surcharges: [surcharge(), surcharge(bad)] }).expect(400)
        expect(res.body).toEqual(error(400, 'INVALID_TIME_WINDOW', SURCHARGE_MESSAGE, ['1']))
      }
    })

    it('accepts a holiday-only surcharge (no weekday, publicHoliday) and audits the flag', async () => {
      const holiday = surcharge({ name: 'Svátek', unit: 'per_booking', weekdays: [], publicHoliday: true })
      const res = await create({ surcharges: [holiday, surcharge({ publicHoliday: true })] }).expect(201)
      expect(res.body.surcharges).toEqual([
        { id: expect.any(Number), ...holiday },
        { id: expect.any(Number), ...surcharge({ publicHoliday: true }) },
      ])
      expect((await audits())[0]?.newValues).toMatchObject({
        surcharges: [holiday, surcharge({ publicHoliday: true })],
      })
    })

    it('answers 400 INVALID_VAT_RATE for a rate outside the centre currency (CZK at jih, EUR at sever)', async () => {
      const vat = error(400, 'INVALID_VAT_RATE', 'The VAT rate must be one of the rates of the centre currency.')
      expect((await create({ vatRateBp: 2300 }).expect(400)).body).toEqual(vat)
      await create({ vatRateBp: 1200 }).expect(201)
      await create({ vatRateBp: 0, validFrom: addDays(today, 400) }).expect(201)
      const severDefault = await defaultGroupIdOf(db, CENTRE_IDS.sever)
      const severBody = (vatRateBp: number) => ({
        ...createBody({ vatRateBp, rows: [row(EVERY_DAY, 480, 1260, [{ groupId: severDefault, amountMinor: 2400 }])] }),
        activityId: ACT.severTennis,
      })
      const eur = await call('post', LISTS, { slug: 'sever', identity: 'test-sever-admin', body: severBody(2100) })
      expect({ status: eur.status, body: eur.body as unknown }).toEqual({ status: 400, body: vat })
      await call('post', LISTS, { slug: 'sever', identity: 'test-sever-admin', body: severBody(2300) }).expect(201)
    })

    it('answers 409 CUSTOMER_GROUP_ARCHIVED for a new cell of an archived group, unless the superseded list priced it', async () => {
      const seniori = PRICING_IDS.groups.seniori
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.customerGroup.update({ where: { id: seniori }, data: { archivedAt: new Date() } }),
      )
      const cells = [
        { groupId: defaultGroupId, amountMinor: 30000 },
        { groupId: seniori, amountMinor: 20000 },
      ]
      const res = await create({ rows: [row(EVERY_DAY, 420, 1320, cells)] }).expect(409)
      expect(res.body).toEqual(error(409, 'CUSTOMER_GROUP_ARCHIVED', 'An archived customer group gets no new prices.'))
      // A list priced Senioři before the group was archived: its successor keeps the column.
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.customerGroup.update({ where: { id: seniori }, data: { archivedAt: null } }),
      )
      const before = await publishedId({ rows: [row(EVERY_DAY, 420, 1320, cells)] })
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.customerGroup.update({ where: { id: seniori }, data: { archivedAt: new Date() } }),
      )
      await create({
        supersedesId: before,
        validFrom: addDays(today, 1),
        rows: [row(EVERY_DAY, 420, 1320, cells)],
      }).expect(201)
      const unknown = await create({
        rows: [row(EVERY_DAY, 420, 1320, [{ groupId: UNKNOWN_ID, amountMinor: 1 }])],
      }).expect(404)
      expect(unknown.body).toEqual(error(404, 'NOT_FOUND', 'The customer group was not found.'))
    })
  })

  describe('[GET] /pricing/price-lists', () => {
    it("lists one activity's drafts and published lists by start; archived ones only with includeArchived=true", async () => {
      const first = await publishedId({ validFrom: today, validTo: addDays(today, 9) })
      const draft = await createId({ name: 'Badminton léto', validFrom: addDays(today, 10) })
      const archived = await publishedId({ name: 'Badminton jaro', validFrom: addDays(today, 20) })
      await call('post', archiveOf(archived)).expect(200)
      const summary = (id: string, status: string, overrides: object) => {
        const { rows: _rows, surcharges: _surcharges, ...header } = dto(id, overrides)
        return { ...header, status }
      }
      const page = (data: object[]) => ({ data, pageSize: 100, pageNumber: 0, pageCount: 1, total: data.length })
      const firstSummary = summary(first, 'published', { validTo: addDays(today, 9) })
      const draftSummary = summary(draft, 'draft', { name: 'Badminton léto', validFrom: addDays(today, 10) })
      const res = await call('get', `${LISTS}?activityId=${ACT.badminton}`, { identity: 'test-reception' }).expect(200)
      expect(res.body).toEqual(page([firstSummary, draftSummary]))
      const all = await call('get', `${LISTS}?activityId=${ACT.badminton}&includeArchived=true`).expect(200)
      expect(all.body).toEqual(
        page([
          firstSummary,
          draftSummary,
          summary(archived, 'archived', { name: 'Badminton jaro', validFrom: addDays(today, 20) }),
        ]),
      )
    })

    it('answers 400 without an activity and 404 for an unknown one', async () => {
      expect((await call('get', LISTS).expect(400)).body).toEqual(invalid(['activityId must be a UUID']))
      expect((await call('get', `${LISTS}?activityId=${UNKNOWN_ID}`).expect(404)).body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('[PUT] /pricing/price-lists/:priceListId', () => {
    it('replaces a draft whole and audits the changed fields only; a no-op writes nothing', async () => {
      const id = await createId()
      const changed = {
        name: 'Badminton zima',
        rows: [
          row([1, 2, 3, 4, 5], 420, 900, [{ groupId: defaultGroupId, amountMinor: 30000 }]),
          row([1, 2, 3, 4, 5], 900, 1320, [{ groupId: defaultGroupId, amountMinor: 35000 }]),
        ],
        surcharges: [surcharge()],
      }
      const res = await call('put', list(id), { body: save(changed) }).expect(200)
      expect(res.body).toEqual({ ...dto(id, changed), surcharges: [{ id: expect.any(Number), ...surcharge() }] })
      const { rows } = await stored(id)
      expect(rows).toHaveLength(2)
      await call('put', list(id), { body: save(changed) }).expect(200)
      const { name: oldName, rows: oldRows, surcharges: oldSurcharges } = save()
      expect(await audits()).toEqual([
        entry(id, null, audited()),
        entry(
          id,
          { name: oldName, rows: oldRows, surcharges: oldSurcharges },
          { name: changed.name, rows: changed.rows, surcharges: [surcharge()] },
        ),
      ])
    })

    it('a PUT that only toggles a surcharge to publicHoliday is a change: stored, answered and audited', async () => {
      const id = await createId({ surcharges: [surcharge()] })
      const holiday = surcharge({ publicHoliday: true })
      const res = await call('put', list(id), { body: save({ surcharges: [holiday] }) }).expect(200)
      expect(res.body.surcharges).toEqual([{ id: expect.any(Number), ...holiday }])
      expect((await stored(id)).surcharges.map((s) => s.publicHoliday)).toEqual([true])
      expect(await audits()).toEqual([
        entry(id, null, audited({ surcharges: [surcharge()] })),
        entry(id, { surcharges: [surcharge()] }, { surcharges: [holiday] }),
      ])
    })

    it('answers 409 PRICE_LIST_PUBLISHED on a published or archived list (immutable, PRC-7) and 404 for an unknown id', async () => {
      const id = await publishedId()
      const before = await stored(id)
      expect((await call('put', list(id), { body: save({ name: 'Jinak' }) }).expect(409)).body).toEqual(PUBLISHED)
      await call('post', archiveOf(id)).expect(200)
      expect((await call('put', list(id), { body: save({ name: 'Jinak' }) }).expect(409)).body).toEqual(PUBLISHED)
      expect((await stored(id)).rows).toEqual(before.rows)
      expect((await call('put', list(UNKNOWN_ID), { body: save() }).expect(404)).body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('[DELETE] /pricing/price-lists/:priceListId', () => {
    it('hard-deletes a draft with its grid and audits it; a published list answers 409', async () => {
      const id = await createId({ surcharges: [surcharge()] })
      await call('delete', list(id)).expect(204)
      expect(
        await inCentre(db, CENTRE_IDS.jih, async (tx) => ({
          lists: await tx.priceList.count({ where: { id } }),
          rows: await tx.priceRow.count({ where: { priceListId: id } }),
          surcharges: await tx.surcharge.count({ where: { priceListId: id } }),
        })),
      ).toEqual({ lists: 0, rows: 0, surcharges: 0 })
      const published = await publishedId()
      expect((await call('delete', list(published)).expect(409)).body).toEqual(PUBLISHED)
      expect((await call('delete', list(id)).expect(404)).body).toEqual(RECORD_NOT_FOUND)
      expect((await audits())[1]).toEqual(entry(id, audited({ surcharges: [surcharge()] }), null))
      expect(await audits()).toHaveLength(4)
    })
  })

  describe('[POST] /pricing/price-lists/:priceListId/publish', () => {
    it('freezes a complete draft (one entry: status); a second publish answers 409', async () => {
      const id = await createId()
      const res = await call('post', publishOf(id)).expect(200)
      expect(res.body).toEqual({ ...dto(id), status: 'published' })
      expect((await call('post', publishOf(id)).expect(409)).body).toEqual(PUBLISHED)
      expect(await audits()).toEqual([
        entry(id, null, audited()),
        entry(id, { status: 'draft' }, { status: 'published' }),
      ])
    })

    it('answers 400 PRICE_LIST_INCOMPLETE without rows or with a row lacking the default price', async () => {
      const empty = await createId({ rows: [] })
      expect((await call('post', publishOf(empty)).expect(400)).body).toEqual(
        error(400, 'PRICE_LIST_INCOMPLETE', INCOMPLETE_MESSAGE, []),
      )
      const studentsOnly = await createId({
        rows: [
          row([1, 2, 3, 4, 5], 420, 900, [{ groupId: defaultGroupId, amountMinor: 30000 }]),
          row([1, 2, 3, 4, 5], 900, 1320, [{ groupId: PRICING_IDS.groups.studenti, amountMinor: 22000 }]),
          row([6, 7], 480, 1320, [{ groupId: defaultGroupId, amountMinor: 36000 }]),
        ],
      })
      expect((await call('post', publishOf(studentsOnly)).expect(400)).body).toEqual(
        error(400, 'PRICE_LIST_INCOMPLETE', INCOMPLETE_MESSAGE, ['1']),
      )
      expect((await stored(studentsOnly)).status).toBe(PriceListStatus.draft)
    })

    it('answers a clear 409 when the centre has no default group (the deploy-window gap), not a 500', async () => {
      const id = await createId()
      const setRule = (joinRule: GroupJoinRule) =>
        inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.customerGroup.update({ where: { id: defaultGroupId }, data: { joinRule } }),
        )
      await setRule(GroupJoinRule.manual)
      try {
        expect((await call('post', publishOf(id)).expect(409)).body).toEqual(
          error(
            409,
            'CONFLICT',
            'The centre has no default customer group yet, so no price list can be published; try again later.',
          ),
        )
      } finally {
        await setRule(GroupJoinRule.automatic)
      }
    })

    it('answers 409 PRICE_LIST_PAST for a list that ended before today; a list made late in a season may start in the past', async () => {
      const ended = await createId({ validFrom: addDays(today, -30), validTo: addDays(today, -1) })
      expect((await call('post', publishOf(ended)).expect(409)).body).toEqual(
        error(409, 'PRICE_LIST_PAST', 'A price list that ended before today cannot be published.'),
      )
      const late = await createId({ validFrom: addDays(today, -30), validTo: today })
      await call('post', publishOf(late)).expect(200)
    })

    it('answers 409 PRICE_LIST_OVERLAP (with the other list) by the pre-check; another filter or adjacent dates are fine', async () => {
      const first = await publishedId({ validTo: addDays(today, 30) })
      const second = await createId({ validFrom: addDays(today, 30) })
      expect((await call('post', publishOf(second)).expect(409)).body).toEqual(overlapError(first))
      expect((await stored(second)).status).toBe(PriceListStatus.draft)
      await publishedId({ validFrom: addDays(today, 31) })
      await publishedId({ indoorFilter: true })
      await publishedId({ surfaceFilter: 'wood' })
      await publishedId({ surfaceFilter: 'wood', indoorFilter: true })
      const wood = await createId({ surfaceFilter: 'wood', validFrom: addDays(today, 100) })
      expect((await call('post', publishOf(wood)).expect(409)).body.code).toBe('PRICE_LIST_OVERLAP')
    })

    it('maps the exclusion constraint (23P01, Prisma P2039) to 409 PRICE_LIST_OVERLAP when the pre-check misses', async () => {
      await publishedId()
      const second = await createId({ validFrom: addDays(today, 10) })
      const entries = await audits()
      const spy = skipPreCheck()
      expect((await call('post', publishOf(second)).expect(409)).body).toEqual(overlapError())
      expect(spy).toHaveBeenCalledTimes(1)
      expect((await stored(second)).status).toBe(PriceListStatus.draft)
      expect(await audits()).toEqual(entries)
    })

    it('serialises concurrent publishes of overlapping drafts: one wins, the other answers 409', async () => {
      const a = await createId()
      const b = await createId({ validFrom: addDays(today, 3) })
      const results = await Promise.all([call('post', publishOf(a)), call('post', publishOf(b))])
      expect(results.map((res) => res.status).sort()).toEqual([200, 409])
      // The pre-check's error, naming the winner: the lock serialised the two publishes (the constraint race has none).
      const winner = results[0].status === 200 ? a : b
      const loser = results.find((res) => res.status === 409)
      expect(loser?.body).toEqual(overlapError(winner))
    })
  })

  describe('supersede (Review Focus 4, ADR-0044)', () => {
    const SQUASH = PRICING_IDS.priceLists.squash
    const squashBody = (validFrom: string) => ({
      activityId: ACT.squash,
      supersedesId: SQUASH,
      ...save({
        name: 'Squash 2026/27 (nové ceny)',
        validFrom,
        validTo: '2027-08-31',
        rows: [row([1, 2, 3, 4, 5], 420, 1320, [{ groupId: defaultGroupId, amountMinor: 35000 }])],
      }),
    })

    it('a superseding draft from tomorrow publishes: the old list stays immutable and ends today, overlap stays impossible', async () => {
      const before = await stored(SQUASH)
      const tomorrow = addDays(today, 1)
      const created = await call('post', LISTS, { body: squashBody(tomorrow) }).expect(201)
      const draftId = created.body.id as string
      expect(created.body).toMatchObject({ status: 'draft', supersedesId: SQUASH, supersededById: null })
      expect((await call('get', list(SQUASH)).expect(200)).body).toMatchObject({
        status: 'published',
        supersededById: draftId,
      })
      const res = await call('post', publishOf(draftId)).expect(200)
      expect(res.body).toMatchObject({ status: 'published', validFrom: tomorrow, supersedesId: SQUASH })
      const after = await stored(SQUASH)
      // A booking of next month quoted on the old list keeps its prices: rows, cells and surcharges are untouched.
      expect({ rows: after.rows, surcharges: after.surcharges }).toEqual({
        rows: before.rows,
        surcharges: before.surcharges,
      })
      expect(after).toMatchObject({ status: PriceListStatus.published, validTo: fromLocalDate(today) })
      expect((await call('get', list(SQUASH)).expect(200)).body).toMatchObject({
        validTo: today,
        supersededById: draftId,
      })
      const entries = await audits()
      expect(entries.slice(1)).toEqual([
        entry(draftId, { status: 'draft' }, { status: 'published' }),
        entry(SQUASH, { validTo: '2027-08-31' }, { validTo: today }),
      ])
      // The database itself refuses to reopen the old list over the new one (exclusion constraint).
      await expect(
        inCentre(db, CENTRE_IDS.jih, (tx) => tx.priceList.update({ where: { id: SQUASH }, data: { validTo: null } })),
      ).rejects.toThrow()
      // A second superseding of the closed list, or another list over those dates, is refused.
      expect((await call('post', LISTS, { body: squashBody(addDays(today, 5)) }).expect(409)).body).toEqual(SUPERSEDED)
      const another = await createId({ validFrom: addDays(today, 7) })
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.priceList.update({ where: { id: another }, data: { activityId: ACT.squash } }),
      )
      expect((await call('post', publishOf(another)).expect(409)).body).toEqual(overlapError(draftId))
    })

    it('archives a predecessor that had not started by the successor’s first day (two entries)', async () => {
      const later = await publishedId({ validFrom: addDays(today, 10) })
      const draft = await createId({ supersedesId: later, validFrom: addDays(today, 5) })
      await call('post', publishOf(draft)).expect(200)
      expect((await stored(later)).status).toBe(PriceListStatus.archived)
      expect((await audits()).slice(-2)).toEqual([
        entry(draft, { status: 'draft' }, { status: 'published' }),
        entry(later, { status: 'published' }, { status: 'archived' }),
      ])
    })

    it('leaves a predecessor that ends before the successor starts unchanged (one entry)', async () => {
      const short = await publishedId({ validTo: addDays(today, 3) })
      const draft = await createId({ supersedesId: short, validFrom: addDays(today, 10) })
      const entries = await audits()
      await call('post', publishOf(draft)).expect(200)
      expect(await stored(short)).toMatchObject({
        status: PriceListStatus.published,
        validTo: fromLocalDate(addDays(today, 3)),
      })
      expect(await audits()).toEqual([...entries, entry(draft, { status: 'draft' }, { status: 'published' })])
    })

    it('audits the superseding draft against its predecessor: the old and the new price, as a change (ADM-5, XC-26)', async () => {
      const open = await publishedId()
      const cells = (amountMinor: number) => [row(EVERY_DAY, 420, 1320, [{ groupId: defaultGroupId, amountMinor }])]
      const draft = await createId({ supersedesId: open, validFrom: addDays(today, 1), rows: cells(35000) })
      // The entry stores the keys that differ.
      expect((await audits()).at(-1)).toEqual(
        entry(
          draft,
          { supersedesId: null, validFrom: today, rows: cells(30000) },
          { supersedesId: open, validFrom: addDays(today, 1), rows: cells(35000) },
        ),
      )
    })

    it('closes an open-ended predecessor the day before an open-ended successor starts', async () => {
      const open = await publishedId()
      const tomorrow = addDays(today, 1)
      const draft = await createId({ supersedesId: open, validFrom: tomorrow, name: 'Badminton 350' })
      await call('post', publishOf(draft)).expect(200)
      expect(await stored(open)).toMatchObject({ status: PriceListStatus.published, validTo: fromLocalDate(today) })
      expect((await audits()).slice(-2)).toEqual([
        entry(draft, { status: 'draft' }, { status: 'published' }),
        entry(open, { validTo: null }, { validTo: today }),
      ])
    })

    it.each([
      ['an open-ended predecessor', null],
      ['a dated predecessor', 60],
    ] as const)(
      'refuses a successor that ends before %s with 409 PRICE_LIST_SUPERSEDED ends_early (Supersede rule: no gap)',
      async (_case, predecessorDays) => {
        const predecessorEnd = predecessorDays === null ? null : addDays(today, predecessorDays)
        const predecessor = await publishedId({ validTo: predecessorEnd })
        const before = await stored(predecessor)
        const early = { supersedesId: predecessor, validFrom: addDays(today, 1), validTo: addDays(today, 30) }
        const draft = await createId(early)
        const entries = await audits()
        expect((await call('post', publishOf(draft)).expect(409)).body).toEqual(
          error(409, 'PRICE_LIST_SUPERSEDED', ENDS_EARLY_MESSAGE, [
            'ends_early',
            addDays(today, 31),
            predecessorEnd ?? 'open',
          ]),
        )
        expect(await stored(predecessor)).toEqual(before)
        expect(await audits()).toEqual(entries)
        // Ending on the predecessor's own last day (or open-ended) leaves no gap.
        const body = save({ validFrom: addDays(today, 1), validTo: predecessorEnd })
        await call('put', list(draft), { body }).expect(200)
        await call('post', publishOf(draft)).expect(200)
      },
    )

    it('refuses a successor with another filter with 409 PRICE_LIST_SUPERSEDED filter_changed', async () => {
      const predecessor = await publishedId()
      for (const filter of [{ indoorFilter: true }, { surfaceFilter: 'wood' }]) {
        const draft = await createId({ supersedesId: predecessor, validFrom: addDays(today, 1), ...filter })
        expect((await call('post', publishOf(draft)).expect(409)).body).toEqual(
          error(
            409,
            'PRICE_LIST_SUPERSEDED',
            'A superseding price list keeps the filter of the list it replaces; make a separate list instead.',
            ['filter_changed'],
          ),
        )
        await call('delete', list(draft)).expect(204)
      }
      expect((await stored(predecessor)).validTo).toBeNull()
    })

    it('leaves the predecessor unchanged when the superseding publish fails on a third list', async () => {
      const predecessor = await publishedId({ validTo: addDays(today, 10) })
      const third = await publishedId({ name: 'Badminton jaro', validFrom: addDays(today, 20) })
      const draft = await createId({ supersedesId: predecessor, validFrom: addDays(today, 5) })
      const before = await stored(predecessor)
      const entries = await audits()
      expect((await call('post', publishOf(draft)).expect(409)).body).toEqual(overlapError(third))
      expect(await stored(predecessor)).toEqual(before)
      expect((await stored(draft)).status).toBe(PriceListStatus.draft)
      expect(await audits()).toEqual(entries)
    })

    it('reads today at the centre, not in UTC: at 23:30 UTC it is already the next day in Prague', async () => {
      // 2026-11-02 23:30 UTC = 2026-11-03 00:30 in Prague (UTC+1).
      freezeDate('2026-11-02T23:30:00Z')
      const endedYesterday = await createId({ validFrom: '2026-10-01', validTo: '2026-11-02' })
      expect((await call('post', publishOf(endedYesterday)).expect(409)).body).toEqual(
        error(409, 'PRICE_LIST_PAST', 'A price list that ended before today cannot be published.'),
      )
      await call('delete', list(endedYesterday)).expect(204)
      const predecessor = await publishedId({ validFrom: '2026-10-01', validTo: '2026-11-03' })
      const draft = await createId({ supersedesId: predecessor, validFrom: '2026-11-02', validTo: '2026-11-03' })
      expect((await call('post', publishOf(draft)).expect(409)).body).toEqual(
        error(409, 'PRICE_LIST_PAST', 'A superseding price list must start today or later.'),
      )
      const body = save({ validFrom: '2026-11-03', validTo: '2026-11-03' })
      await call('put', list(draft), { body }).expect(200)
      await call('post', publishOf(draft)).expect(200)
      expect(await stored(predecessor)).toMatchObject({ validTo: fromLocalDate('2026-11-02') })
    })

    it('answers 409 PRICE_LIST_PAST for a superseding draft that starts before today (nothing changes retroactively)', async () => {
      const draft = await call('post', LISTS, { body: squashBody(addDays(today, -1)) }).expect(201)
      expect((await call('post', publishOf(draft.body.id as string)).expect(409)).body).toEqual(
        error(409, 'PRICE_LIST_PAST', 'A superseding price list must start today or later.'),
      )
      expect((await stored(SQUASH)).validTo).toEqual(fromLocalDate('2027-08-31'))
    })

    it('answers 409 PRICE_LIST_DRAFT_EXISTS for a second open draft of the same list', async () => {
      await call('post', LISTS, { body: squashBody(addDays(today, 1)) }).expect(201)
      expect((await call('post', LISTS, { body: squashBody(addDays(today, 2)) }).expect(409)).body).toEqual(
        error(409, 'PRICE_LIST_DRAFT_EXISTS', 'This price list already has an open draft that supersedes it.'),
      )
    })

    it('answers 409 PRICE_LIST_SUPERSEDED for a draft, an archived list, another activity’s list, or a predecessor archived meanwhile', async () => {
      const draft = await createId()
      expect((await create({ supersedesId: draft }).expect(409)).body).toEqual(SUPERSEDED)
      expect((await create({ supersedesId: SQUASH }).expect(409)).body).toEqual(SUPERSEDED)
      const archived = await publishedId()
      await call('post', archiveOf(archived)).expect(200)
      expect((await create({ supersedesId: archived }).expect(409)).body).toEqual(SUPERSEDED)
      expect((await create({ supersedesId: UNKNOWN_ID }).expect(404)).body).toEqual(RECORD_NOT_FOUND)
      const pending = await call('post', LISTS, { body: squashBody(addDays(today, 1)) }).expect(201)
      // A list with an open superseding draft cannot be archived through the api...
      expect((await call('post', archiveOf(SQUASH)).expect(409)).body).toEqual(
        error(
          409,
          'PRICE_LIST_DRAFT_EXISTS',
          'This price list has an open draft that supersedes it; publish or delete the draft first.',
          [pending.body.id as string],
        ),
      )
      expect((await stored(SQUASH)).status).toBe(PriceListStatus.published)
      // ...so a predecessor archived meanwhile (another writer) is caught at publish.
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.priceList.update({ where: { id: SQUASH }, data: { status: PriceListStatus.archived } }),
      )
      expect((await call('post', publishOf(pending.body.id as string)).expect(409)).body).toEqual(SUPERSEDED)
    })
  })

  describe('[POST] /pricing/price-lists/:priceListId/archive', () => {
    it('archives a published list once (idempotent, one entry); a draft is deleted instead (409)', async () => {
      const id = await publishedId()
      const res = await call('post', archiveOf(id)).expect(200)
      expect(res.body).toEqual({ ...dto(id), status: 'archived' })
      await call('post', archiveOf(id)).expect(200)
      expect((await audits()).slice(2)).toEqual([entry(id, { status: 'published' }, { status: 'archived' })])
      expect((await call('post', publishOf(id)).expect(409)).body).toEqual(PUBLISHED)
      const draft = await createId()
      expect((await call('post', archiveOf(draft)).expect(409)).body).toEqual(
        error(409, 'CONFLICT', 'A draft is deleted, not archived.'),
      )
      // The archived list frees its dates: a new list may take them.
      await publishedId()
    })
  })
})

/** class-validator's messages for `{}`: every field is required, the nullable ones too. */
const EMPTY_BODY_ERRORS = [
  'activityId must be a UUID',
  'supersedesId must be a UUID',
  'name must be a string',
  'name must be longer than or equal to 1 characters',
  'validFrom must be a calendar date YYYY-MM-DD.',
  'validTo must be a calendar date YYYY-MM-DD.',
  'unit must be one of the following values: per_hour, per_slot',
  'vatRateBp must not be greater than 10000',
  'vatRateBp must not be less than 0',
  'vatRateBp must be an integer number',
  'surfaceFilter must be one of the following values: clay, carpet, concrete, hard, artificial_grass, wood, sand, other',
  'indoorFilter must be a boolean value',
  'rows must contain no more than 60 elements',
  'rows must be an array',
  'surcharges must contain no more than 20 elements',
  'surcharges must be an array',
]

/** A NUL in the name, 2026-02-30, and money, minutes, weekdays and a surface out of range. */
const OUT_OF_RANGE_ERRORS = [
  'name must not contain control characters.',
  'validFrom must be a calendar date YYYY-MM-DD.',
  'vatRateBp must not be greater than 10000',
  'rows.0.each value in weekdays must not be less than 1',
  'rows.0.each value in weekdays must not be greater than 7',
  'rows.0.startMinute must not be less than 0',
  'rows.0.endMinute must not be greater than 1440',
  'rows.0.cells.0.amountMinor must not be greater than 10000000',
  'surcharges.0.amountMinor must not be less than 0',
  'surcharges.0.publicHoliday must be a boolean value',
  'surcharges.0.fromMinute must not be greater than 1439',
  'surcharges.0.appliesSurface must be one of the following values: clay, carpet, concrete, hard, artificial_grass, wood, sand, other',
]
