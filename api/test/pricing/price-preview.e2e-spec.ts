import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { PREVIEW_PATH, PRICE_LISTS_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const PREVIEW = `/${PRICING_PATH}/${PRICE_LISTS_PATH}/${PREVIEW_PATH}`
const LISTS = `/${PRICING_PATH}/${PRICE_LISTS_PATH}`
const ACT = CATALOGUE_IDS.activities
const G = PRICING_IDS.groups
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const SQUASH_KURT_2 = court(2)
const BADMINTON_KURT_1 = court(7)
/** The unsaved list's id in the preview lines. */
const UNSAVED = '00000000-0000-0000-0000-000000000000'
const GROUP_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The customer group was not found.' }
const MON_FRI = { weekdays: [1, 2, 3, 4, 5], publicHoliday: false }
const SURCHARGE_WINDOW = {
  statusCode: 400,
  code: 'INVALID_TIME_WINDOW',
  message:
    'Every surcharge needs ascending distinct weekdays or public holidays, and a window of whole quarter-hours that starts before it ends.',
  details: ['0'],
}
const conflict = (message: string) => ({ statusCode: 409, code: 'CATALOGUE_ITEM_ARCHIVED', message })

interface Cell {
  groupId: string
  amountMinor: number
}
interface Row {
  id?: string
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  cells: Cell[]
}
interface ListBody {
  rows: Row[]
  surcharges: object[]
  [key: string]: unknown
}

const unpriced = (reason: string) => ({ priced: false, reason, totalMinor: null, lines: [], vat: [] })

/** Pricing design §4, §5, §9 T5 and §9.1: the preview of an unsaved price list (PRC-9). */
describe('PriceListsController (preview)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let defaultGroupId: string
  /** The seeded "Squash 2026/27" as the editor holds it: the published list's body without ids. */
  let squash: ListBody

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    defaultGroupId = await defaultGroupIdOf(db, CENTRE_IDS.jih)
    const res = await request(app.getHttpServer())
      .get(centreUrl('jih', `${LISTS}/${PRICING_IDS.priceLists.squash}`))
      .set(getAuthHeader('test-centre-admin'))
      .expect(200)
    const { name, validFrom, validTo, unit, vatRateBp, surfaceFilter, indoorFilter, rows, surcharges } =
      res.body as ListBody
    squash = {
      name,
      validFrom,
      validTo,
      unit,
      vatRateBp,
      surfaceFilter,
      indoorFilter,
      rows: rows.map(({ id: _id, ...row }) => row),
      surcharges,
    }
  })

  afterAll(async () => {
    await app.close()
  })

  /** Út 3. 11. 2026 9:00–10:00 on Squash Kurt 2 for `groupId`, with `list` (the seeded Squash body by default). */
  const body = (overrides: object = {}, list: object = squash) => ({
    activityId: ACT.squash,
    list,
    resourceId: SQUASH_KURT_2,
    date: '2026-11-03',
    startMinute: 540,
    minutes: 60,
    groupId: defaultGroupId,
    ...overrides,
  })
  const withList = (overrides: object) => ({ ...squash, ...overrides })
  const post = (payload: object, identity: TestUsername = 'test-centre-admin', slug = 'jih') =>
    request(app.getHttpServer()).post(centreUrl(slug, PREVIEW)).set(getAuthHeader(identity)).send(payload)
  const preview = async (payload: object) => {
    const res = await post(payload)
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })
    return res.body as { priced: boolean; totalMinor: number | null; lines: { groupId?: string }[] }
  }
  /** Every pricing row of jih: a preview writes none of them. */
  const counts = () =>
    inCentre(db, CENTRE_IDS.jih, async (tx) => ({
      lists: await tx.priceList.count(),
      rows: await tx.priceRow.count(),
      cells: await tx.priceCell.count(),
      surcharges: await tx.surcharge.count(),
      groups: await tx.customerGroup.count(),
      audit: await tx.auditLogEntry.count(),
    }))

  /** Every day and holiday 0:00–24:00 at 300 Kč for Všichni, from the seeded list's start, `validTo` as given. */
  const allDay = (validTo: string | null) =>
    withList({
      validTo,
      surcharges: [],
      rows: [
        { weekdays: [1, 2, 3, 4, 5, 6, 7], publicHoliday: false, startMinute: 0, endMinute: 1440 },
        { weekdays: [], publicHoliday: true, startMinute: 0, endMinute: 1440 },
      ].map((band) => ({ ...band, cells: [{ groupId: defaultGroupId, amountMinor: 30000 }] })),
    })
  /** Sets `archivedAt` on a seeded activity, court or group of jih (the archive routes would also lock and audit). */
  const archive = (kind: 'activity' | 'resource' | 'group', id: string, archivedAt: Date | null) =>
    inCentre(db, CENTRE_IDS.jih, async (tx) => {
      if (kind === 'activity') await tx.activity.update({ where: { id }, data: { archivedAt } })
      else if (kind === 'resource') await tx.resource.update({ where: { id }, data: { archivedAt } })
      else await tx.customerGroup.update({ where: { id }, data: { archivedAt } })
    })

  describe(`[POST] ${PREVIEW}`, () => {
    describe('security (§9.1)', () => {
      it('centre-admin only: 401, 404 for a customer and a platform admin, 403 without otp and for reception', async () => {
        await expectStaffProtected(app, 'post', centreUrl('jih', PREVIEW), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      })

      it('403 for test-reception with a valid body, 200 for test-centre-admin with the same body', async () => {
        const reception = await post(body(), 'test-reception')
        expect({ status: reception.status, body: reception.body }).toEqual({
          status: 403,
          body: { statusCode: 403, code: 'FORBIDDEN', message: expect.any(String) },
        })
        const admin = await post(body())
        expect({ status: admin.status, priced: admin.body.priced }).toEqual({ status: 200, priced: true })
      })

      it("404 for another centre's activity, resource, previewed group or cell group (XC-3)", async () => {
        const severDefault = await defaultGroupIdOf(db, CENTRE_IDS.sever)
        const url = centreUrl('jih', PREVIEW)
        await expectForeignCentre404(app, 'post', url, body({ activityId: ACT.severTennis }))
        await expectForeignCentre404(app, 'post', url, body({ resourceId: CATALOGUE_IDS.resources.severCourt1 }))
        await expectForeignCentre404(app, 'post', url, body({ groupId: severDefault }))
        const [first, ...rest] = squash.rows
        const foreignCell = { ...first, cells: [...(first?.cells ?? []), { groupId: severDefault, amountMinor: 100 }] }
        await expectForeignCentre404(app, 'post', url, body({}, withList({ rows: [foreignCell, ...rest] })))
      })

      it('rejects unknown properties at the top and in the list, and client amounts (whitelist, XC-8)', async () => {
        const res = await post({
          ...body({}, withList({ id: UNSAVED, status: 'draft' })),
          totalMinor: 1,
          centreId: 'x',
        })
        expect({ status: res.status, body: res.body }).toEqual({
          status: 400,
          body: invalid([
            'property totalMinor should not exist',
            'property centreId should not exist',
            'list.property id should not exist',
            'list.property status should not exist',
          ]),
        })
      })
    })

    it('prices the seeded Squash body Út 3. 11. 9:00–10:00 Kurt 2 for Všichni: 300 Kč, band Po–Pá 7–15, VAT 21 %', async () => {
      const before = await counts()
      const res = await post(body()).expect(200)
      expect(res.body).toEqual({
        priced: true,
        reason: null,
        totalMinor: 30000,
        lines: [
          {
            kind: 'court_time',
            priceListId: UNSAVED,
            priceRowId: null,
            groupId: defaultGroupId,
            band: { ...MON_FRI, startMinute: 420, endMinute: 900 },
            startsAt: '2026-11-03T08:00:00.000Z',
            endsAt: '2026-11-03T09:00:00.000Z',
            minutes: 60,
            unit: 'per_hour',
            unitPriceMinor: 30000,
            amountMinor: 30000,
            vatRateBp: 2100,
          },
        ],
        vat: [{ rateBp: 2100, grossMinor: 30000, vatMinor: 5207 }],
      })
      expect(await counts()).toEqual(before)
    })

    it('prices the same body for Studenti at 220 Kč (its own cell)', async () => {
      const res = await preview(body({ groupId: G.studenti }))
      expect({ total: res.totalMinor, groups: res.lines.map((line) => line.groupId) }).toEqual({
        total: 22000,
        groups: [G.studenti],
      })
    })

    it('prices the unsaved edit, not the published list: Všichni 7–15 at 310 Kč → 310 Kč, nothing written', async () => {
      const before = await counts()
      const rows = squash.rows.map((row) =>
        row.startMinute === 420 && !row.publicHoliday && row.weekdays.length === 5
          ? {
              ...row,
              cells: row.cells.map((cell) =>
                cell.groupId === defaultGroupId ? { ...cell, amountMinor: 31000 } : cell,
              ),
            }
          : row,
      )
      const res = await preview(body({}, withList({ rows })))
      expect(res.totalMinor).toBe(31000)
      expect(await counts()).toEqual(before)
    })

    it('falls back to the default price for a group without a cell: Studenti Út 16:00 → 400 Kč as Všichni', async () => {
      const res = await preview(body({ groupId: G.studenti, startMinute: 960 }))
      expect({ total: res.totalMinor, groups: res.lines.map((line) => line.groupId) }).toEqual({
        total: 40000,
        groups: [defaultGroupId],
      })
    })

    it("uses the centre's public holidays: Út 17. 11. 9:00 → the holiday row's 400 Kč", async () => {
      const res = await post(body({ date: '2026-11-17' })).expect(200)
      expect({ total: res.body.totalMinor, band: res.body.lines[0].band }).toEqual({
        total: 40000,
        band: { weekdays: [], publicHoliday: true, startMinute: 0, endMinute: 1440 },
      })
    })

    it('adds an unsaved holiday-only surcharge on Út 17. 11. 9:00: the holiday row 400 Kč + 30 Kč', async () => {
      const holiday = {
        name: 'Svátek',
        amountMinor: 3000,
        unit: 'per_booking',
        weekdays: [],
        publicHoliday: true,
        fromMinute: 0,
        toMinute: 1440,
        appliesIndoor: null,
        appliesFloodlit: null,
        appliesSurface: null,
      }
      const res = await post(body({ date: '2026-11-17' }, withList({ surcharges: [holiday] }))).expect(200)
      expect({ total: res.body.totalMinor, lines: res.body.lines }).toEqual({
        total: 40000 + 3000,
        lines: [
          expect.objectContaining({ kind: 'court_time', amountMinor: 40000, unitPriceMinor: 40000, minutes: 60 }),
          {
            kind: 'surcharge',
            priceListId: UNSAVED,
            surchargeId: null,
            name: 'Svátek',
            unit: 'per_booking',
            minutes: null,
            unitPriceMinor: 3000,
            amountMinor: 3000,
            vatRateBp: 2100,
          },
        ],
      })
    })

    it('splits a time across two bands and adds an unsaved surcharge with a null id', async () => {
      const surcharge = {
        name: 'Osvětlení',
        amountMinor: 5000,
        unit: 'per_hour',
        weekdays: [2],
        publicHoliday: false,
        fromMinute: 900,
        toMinute: 960,
        appliesIndoor: null,
        appliesFloodlit: null,
        appliesSurface: null,
      }
      const res = await post(body({ startMinute: 870 }, withList({ surcharges: [surcharge] }))).expect(200)
      expect({
        total: res.body.totalMinor,
        lines: res.body.lines.map((line: { amountMinor: number }) => line),
      }).toEqual({
        total: 15000 + 20000 + 2500,
        lines: [
          expect.objectContaining({ kind: 'court_time', amountMinor: 15000, unitPriceMinor: 30000, minutes: 30 }),
          expect.objectContaining({ kind: 'court_time', amountMinor: 20000, unitPriceMinor: 40000, minutes: 30 }),
          {
            kind: 'surcharge',
            priceListId: UNSAVED,
            surchargeId: null,
            name: 'Osvětlení',
            unit: 'per_hour',
            minutes: 30,
            unitPriceMinor: 5000,
            amountMinor: 2500,
            vatRateBp: 2100,
          },
        ],
      })
    })

    it('a midnight crossing needs the list on both days: Út 3. 11. 23:00 + 120 min, ending 3. 11. → no_price_list', async () => {
      const res = await post(body({ startMinute: 1380, minutes: 120 }, allDay('2026-11-03'))).expect(200)
      expect(res.body).toEqual(unpriced('no_price_list'))
    })

    it('the same time with an open-ended list is priced across both days: one 120-minute line, 600 Kč', async () => {
      const res = await post(body({ startMinute: 1380, minutes: 120 }, allDay(null))).expect(200)
      expect(res.body).toEqual({
        priced: true,
        reason: null,
        totalMinor: 60000,
        lines: [
          {
            kind: 'court_time',
            priceListId: UNSAVED,
            priceRowId: null,
            groupId: defaultGroupId,
            band: { weekdays: [1, 2, 3, 4, 5, 6, 7], publicHoliday: false, startMinute: 0, endMinute: 1440 },
            startsAt: '2026-11-03T22:00:00.000Z',
            endsAt: '2026-11-04T00:00:00.000Z',
            minutes: 120,
            unit: 'per_hour',
            unitPriceMinor: 30000,
            amountMinor: 60000,
            vatRateBp: 2100,
          },
        ],
        vat: [{ rateBp: 2100, grossMinor: 60000, vatMinor: 10413 }],
      })
    })

    it('a DST-gap start resolves forward: Ne 28. 3. 2027 2:00 (Europe/Prague) starts at the 3:00 local instant', async () => {
      const res = await post(body({ date: '2027-03-28', startMinute: 120 }, allDay(null))).expect(200)
      expect({
        total: res.body.totalMinor,
        startsAt: res.body.lines[0].startsAt,
        endsAt: res.body.lines[0].endsAt,
      }).toEqual({
        total: 30000,
        startsAt: '2027-03-28T01:00:00.000Z',
        endsAt: '2027-03-28T02:00:00.000Z',
      })
    })

    describe('archived catalogue items and groups', () => {
      it.each<[string, 'activity' | 'resource', () => string, string]>([
        ['activity', 'activity', () => ACT.squash, 'The activity is archived.'],
        ['court', 'resource', () => SQUASH_KURT_2, 'The resource is archived.'],
      ])('409 CATALOGUE_ITEM_ARCHIVED for an archived %s', async (_name, kind, id, message) => {
        await archive(kind, id(), new Date())
        try {
          const res = await post(body())
          expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: conflict(message) })
        } finally {
          await archive(kind, id(), null)
        }
      })

      it('an archived group is priced, as the previewed group and as a cell group (a superseding draft keeps it)', async () => {
        await archive('group', G.studenti, new Date())
        try {
          const asPreviewed = await preview(body({ groupId: G.studenti }))
          expect({ total: asPreviewed.totalMinor, groups: asPreviewed.lines.map((line) => line.groupId) }).toEqual({
            total: 22000,
            groups: [G.studenti],
          })
          // The seeded body carries a Studenti cell: priced for Všichni, the archived column does not refuse it.
          const asCell = await preview(body())
          expect({ total: asCell.totalMinor, groups: asCell.lines.map((line) => line.groupId) }).toEqual({
            total: 30000,
            groups: [defaultGroupId],
          })
        } finally {
          await archive('group', G.studenti, null)
        }
      })
    })

    describe('"Bez ceny": an unpriced time is a 200 answer with its reason', () => {
      // Built lazily: the seeded body and the default group are read in beforeAll.
      it.each<[string, () => object, string]>([
        ['a date after the list ends → no_price_list', () => body({ date: '2027-09-01' }), 'no_price_list'],
        ['a date before the list starts → no_price_list', () => body({ date: '2026-08-31' }), 'no_price_list'],
        [
          'a surface filter the court does not match (clay vs wood) → no_price_list',
          () => body({}, withList({ surfaceFilter: 'clay' })),
          'no_price_list',
        ],
        [
          'an outdoor filter on an indoor court → no_price_list',
          () => body({}, withList({ indoorFilter: false })),
          'no_price_list',
        ],
        [
          'So 7. 11. 7:00, before the weekend band → no_price_row',
          () => body({ date: '2026-11-07', startMinute: 420 }),
          'no_price_row',
        ],
        ['Út 22:00, after the last band → no_price_row', () => body({ startMinute: 1320 }), 'no_price_row'],
      ])('%s', async (_name, payload, reason) => {
        const res = await post(payload()).expect(200)
        expect(res.body).toEqual(unpriced(reason))
      })

      it('a body without the default cell → no_price, even for a group with its own cell', async () => {
        const rows = squash.rows.map((row) => ({
          ...row,
          cells: row.cells.filter((cell) => cell.groupId !== defaultGroupId),
        }))
        for (const groupId of [defaultGroupId, G.studenti]) {
          const res = await post(body({ groupId }, withList({ rows }))).expect(200)
          expect(res.body).toEqual(unpriced('no_price'))
        }
      })

      it('the filter matches when the court has it: wood → priced', async () => {
        const res = await preview(body({}, withList({ surfaceFilter: 'wood', indoorFilter: true })))
        expect(res.totalMinor).toBe(30000)
      })
    })

    describe('400', () => {
      it('an empty body: every field named', async () => {
        const res = await post({})
        expect({ status: res.status, body: res.body }).toEqual({
          status: 400,
          body: invalid([
            'activityId must be a UUID',
            'list must be an object',
            'resourceId must be a UUID',
            'date must be a calendar date YYYY-MM-DD.',
            'startMinute must not be greater than 1439',
            'startMinute must not be less than 0',
            'startMinute must be an integer number',
            'minutes must not be greater than 480',
            'minutes must not be less than 1',
            'minutes must be an integer number',
            'groupId must be a UUID',
          ]),
        })
      })

      it('the body rules of a save: overlapping rows, a bad band, a foreign VAT rate, an inverted window', async () => {
        const [first] = squash.rows
        const cases: [object, object][] = [
          [
            withList({ rows: [...squash.rows, { ...first, startMinute: 600, endMinute: 660 }] }),
            {
              statusCode: 400,
              code: 'PRICE_ROWS_OVERLAP',
              message: 'Two rows of the price list overlap on the same day.',
              details: ['0', '4'],
            },
          ],
          [
            withList({ rows: [{ ...first, startMinute: 425 }] }),
            {
              statusCode: 400,
              code: 'INVALID_PRICE_BAND',
              message:
                'Every row needs ascending distinct weekdays or public holidays, and a band of whole quarter-hours that starts before it ends.',
              details: ['0'],
            },
          ],
          [
            withList({ vatRateBp: 2300 }),
            {
              statusCode: 400,
              code: 'INVALID_VAT_RATE',
              message: 'The VAT rate must be one of the rates of the centre currency.',
            },
          ],
          [
            withList({ validTo: '2026-08-01' }),
            {
              statusCode: 400,
              code: 'INVALID_TIME_WINDOW',
              message: 'The price list must end on or after the day it starts.',
            },
          ],
        ]
        for (const [list, expected] of cases) {
          const res = await post(body({}, list))
          expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: expected })
        }
      })

      it('a surcharge window off the quarter-hour (15:05) → INVALID_TIME_WINDOW for that surcharge, as a save', async () => {
        const surcharge = {
          name: 'Osvětlení',
          amountMinor: 5000,
          unit: 'per_hour',
          weekdays: [2],
          publicHoliday: false,
          fromMinute: 905,
          toMinute: 960,
          appliesIndoor: null,
          appliesFloodlit: null,
          appliesSurface: null,
        }
        const res = await post(body({}, withList({ surcharges: [surcharge] })))
        expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: SURCHARGE_WINDOW })
      })

      it('a length off the slot → INVALID_BOOKING_LENGTHS; a court of another activity → RESOURCE_NOT_FOR_ACTIVITY', async () => {
        const length = await post(body({ minutes: 45 }))
        expect({ status: length.status, body: length.body }).toEqual({
          status: 400,
          body: {
            statusCode: 400,
            code: 'INVALID_BOOKING_LENGTHS',
            message: 'The length must be a multiple of the 30-minute slot.',
          },
        })
        const resource = await post(body({ resourceId: BADMINTON_KURT_1 }))
        expect({ status: resource.status, body: resource.body }).toEqual({
          status: 400,
          body: {
            statusCode: 400,
            code: 'RESOURCE_NOT_FOR_ACTIVITY',
            message: 'The resource does not serve this activity.',
          },
        })
      })

      it('dates outside 2000–2100, out-of-range minutes and lengths', async () => {
        const res = await post(
          body({ date: '2101-01-01', startMinute: 1440, minutes: 481 }, withList({ validFrom: '1999-12-31' })),
        )
        expect({ status: res.status, body: res.body }).toEqual({
          status: 400,
          body: invalid([
            'list.validFrom must be a calendar date YYYY-MM-DD.',
            'date must be a calendar date YYYY-MM-DD.',
            'startMinute must not be greater than 1439',
            'minutes must not be greater than 480',
          ]),
        })
      })
    })

    it('404 for an unknown activity and an unknown group', async () => {
      const activity = await post(body({ activityId: '00000000-0000-4000-8000-00000000dead' }))
      expect({ status: activity.status, body: activity.body }).toEqual({ status: 404, body: RECORD_NOT_FOUND })
      const group = await post(body({ groupId: '00000000-0000-4000-8000-00000000dead' }))
      expect({ status: group.status, body: group.body }).toEqual({ status: 404, body: GROUP_NOT_FOUND })
    })
  })
})
