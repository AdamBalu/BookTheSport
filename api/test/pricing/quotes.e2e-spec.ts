import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { ChargeUnit } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { Public } from '../../src/auth/authentication/public.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CustomLogger } from '../../src/logging/logger.service'
import { DESK_QUOTES_PATH, PRICING_PATH, QUOTES_PATH } from '../../src/pricing/config'
import { orderFingerprint } from '../../src/pricing/engine/order-fingerprint'
import { PricingModule } from '../../src/pricing/pricing.module'
import { PricingQuoteService } from '../../src/pricing/quotes/pricing-quote.service'
import { DeskQuoteDto as DeskQuote } from '../../src/pricing/quotes/quotes.dto'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'
import { expectForeignCentre404, expectSignedIn, expectStaffProtected } from '../utils/security.utils'

const QUOTES = `/${PRICING_PATH}/${QUOTES_PATH}`
const DESK_QUOTES = `/${PRICING_PATH}/${DESK_QUOTES_PATH}`
const ACT = CATALOGUE_IDS.activities
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const SQUASH_KURT_1 = court(1)
const SQUASH_KURT_2 = court(2)
const TENIS_KURT_1 = court(13)
const TENIS_KURT_3 = court(15)
const ADD_ON = { raketa: 'ca7a0000-0000-4000-8000-000000030001', mice: 'ca7a0000-0000-4000-8000-000000030002' }
const KOSIK = 'ca7a0000-0000-4000-8000-000000030003'
const SEVER_PROFILE = 'c2000000-0000-4000-8000-000000000102'
const SEVER_ADD_ON = 'ca7a0000-0000-4000-8000-000000039101'
const G = PRICING_IDS.groups
const HEX_64 = /^[0-9a-f]{64}$/

interface QuoteBody {
  activityId: string
  resourceId: string
  startsAt: string
  minutes: number
  addOns: { addOnId: string; quantity: number }[]
  customerProfileId?: string | null
}

const squash = (startsAt: string, overrides: Partial<QuoteBody> = {}): QuoteBody => ({
  activityId: ACT.squash,
  resourceId: SQUASH_KURT_1,
  startsAt,
  minutes: 60,
  addOns: [],
  ...overrides,
})

interface QuoteLine {
  kind: string
  groupId?: string
  minutes: number | null
  unitPriceMinor: number
  amountMinor: number
}
interface QuoteBodyDto {
  currency: string
  totalMinor: number
  regularTotalMinor: number
  appliedGroups: { groupId: string; name: string }[]
  lines: QuoteLine[]
  vat: { rateBp: number; grossMinor: number; vatMinor: number }[]
  fingerprint: string
}

/** The amounts of a quote: total, the lines as `[kind, minutes, unit price, amount]`, the applied groups by name. */
const amounts = (body: QuoteBodyDto) => ({
  total: body.totalMinor,
  lines: body.lines.map((line) => [line.kind, line.minutes, line.unitPriceMinor, line.amountMinor]),
  applied: body.appliedGroups.map((group) => group.name),
})

const PRICE_SLOTS_PROBE = '/price-slots-probe'

interface PriceSlotsBody {
  activityId: string
  date: string
  resources: { id: string; slotStarts: string[] }[]
  customerProfileId: string | null
  minutes?: number
}

/** Spec-local: `PricingQuoteService.priceSlots` (customer-booking design §5.1) behind a centre-scoped route. */
@Public()
@Needs.core()
@Controller(PRICE_SLOTS_PROBE.slice(1))
class PriceSlotsProbeController {
  constructor(private readonly quotes: PricingQuoteService) {}

  @Post()
  @HttpCode(200)
  async priceSlots(@Body() body: PriceSlotsBody) {
    const prices = await this.quotes.priceSlots({
      ...body,
      resources: body.resources.map((r) => ({ id: r.id, slotStarts: r.slotStarts.map((s) => new Date(s)) })),
    })
    return Object.fromEntries([...prices].map(([id, byStart]) => [id, Object.fromEntries(byStart)]))
  }
}

@Module({ imports: [PricingModule], controllers: [PriceSlotsProbeController] })
class PriceSlotsProbeModule {}

describe('QuotesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let defaultGroupId: string

  beforeAll(async () => {
    app = await createTestApp({ imports: [PriceSlotsProbeModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    defaultGroupId = await defaultGroupIdOf(db, CENTRE_IDS.jih)
    // A sever add-on: a foreign id in a jih body (XC-3); the seed gives sever none.
    await inCentre(db, CENTRE_IDS.sever, (tx) =>
      tx.addOn.create({
        data: {
          id: SEVER_ADD_ON,
          centreId: CENTRE_IDS.sever,
          activityId: ACT.severTennis,
          name: 'Balls',
          priceMinor: 300,
          unit: ChargeUnit.per_booking,
          sortOrder: 0,
        },
      }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  const post = (path: string, body: object, identity: TestUsername = 'test-reception', slug = 'jih') =>
    request(app.getHttpServer()).post(centreUrl(slug, path)).set(getAuthHeader(identity)).send(body)
  const desk = async (body: QuoteBody, identity: TestUsername = 'test-reception') => {
    const res = await post(DESK_QUOTES, { customerProfileId: null, ...body }, identity)
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 200, code: undefined })
    return res.body as QuoteBodyDto
  }
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, CENTRE_IDS.jih, fn)

  describe(`[POST] ${QUOTES}`, () => {
    it('401 without a token and with a garbage token', async () => {
      await expectSignedIn(app, 'post', centreUrl('jih', QUOTES))
    })

    it("prices test-customer's own profile: Squash Po 9:00 → 220 Kč as Studenti, every field", async () => {
      const res = await post(QUOTES, squash('2026-11-02T08:00:00.000Z'), 'test-customer').expect(200)
      expect(res.body).toEqual({
        priced: true,
        currency: 'CZK',
        totalMinor: 22000,
        regularTotalMinor: 30000,
        appliedGroups: [{ groupId: G.studenti, name: 'Studenti' }],
        lines: [
          {
            kind: 'court_time',
            priceListId: PRICING_IDS.priceLists.squash,
            priceRowId: expect.any(String),
            groupId: G.studenti,
            band: { weekdays: [1, 2, 3, 4, 5], publicHoliday: false, startMinute: 420, endMinute: 900 },
            startsAt: '2026-11-02T08:00:00.000Z',
            endsAt: '2026-11-02T09:00:00.000Z',
            minutes: 60,
            unit: 'per_hour',
            unitPriceMinor: 22000,
            amountMinor: 22000,
            vatRateBp: 2100,
          },
        ],
        vat: [{ rateBp: 2100, grossMinor: 22000, vatMinor: 3818 }],
        slots: [
          {
            startsAt: '2026-11-02T08:00:00.000Z',
            endsAt: '2026-11-02T08:30:00.000Z',
            amountMinor: 11000,
            groupId: G.studenti,
          },
          {
            startsAt: '2026-11-02T08:30:00.000Z',
            endsAt: '2026-11-02T09:00:00.000Z',
            amountMinor: 11000,
            groupId: G.studenti,
          },
        ],
        fingerprint: expect.stringMatching(HEX_64),
        quotedAt: expect.any(String),
      })
    })

    it('prices a caller without a profile here by the default group alone', async () => {
      const res = await post(QUOTES, squash('2026-11-02T08:00:00.000Z'), 'test-claimer').expect(200)
      expect(amounts(res.body as QuoteBodyDto)).toEqual({
        total: 30000,
        lines: [['court_time', 60, 30000, 30000]],
        applied: ['Všichni'],
      })
    })

    it("prices sever's Tennis in EUR at 23 %: Court 1 Mon 9:00 → 24.00", async () => {
      const body = { ...squash('2026-11-02T08:00:00.000Z'), activityId: ACT.severTennis }
      const res = await post(
        QUOTES,
        { ...body, resourceId: CATALOGUE_IDS.resources.severCourt1 },
        'test-customer',
        'sever',
      )
      expect({ status: res.status, currency: res.body.currency, vat: res.body.vat }).toEqual({
        status: 200,
        currency: 'EUR',
        vat: [{ rateBp: 2300, grossMinor: 2400, vatMinor: 449 }],
      })
    })

    it('answers a time without a price with 200 and its reason', async () => {
      const body = squash('2026-11-03T09:00:00.000Z', { activityId: ACT.tenis, resourceId: TENIS_KURT_1 })
      const res = await post(QUOTES, body, 'test-customer').expect(200)
      expect(res.body).toEqual({ priced: false, reason: 'no_price_list', date: '2026-11-03', minute: 600 })
    })

    it('rejects a customerProfileId and every client amount (customer isolation, XC-8)', async () => {
      const body = { ...squash('2026-11-02T08:00:00.000Z'), customerProfileId: PEOPLE_IDS.evaSvobodova }
      const extras = { totalMinor: 1, priceMinor: 1, amountMinor: 1 }
      const res = await post(QUOTES, { ...body, ...extras }, 'test-customer').expect(400)
      expect(res.body).toEqual(
        invalid([
          'property customerProfileId should not exist',
          'property totalMinor should not exist',
          'property priceMinor should not exist',
          'property amountMinor should not exist',
        ]),
      )
    })

    it('takes an add-on’s own VAT rate into the quote and its fingerprint; null is the list’s rate', async () => {
      const body = squash('2026-11-02T08:00:00.000Z', { addOns: [{ addOnId: ADD_ON.mice, quantity: 1 }] })
      const byList = await desk(body)
      expect(byList.vat).toEqual([{ rateBp: 2100, grossMinor: 33000, vatMinor: 5727 }])
      await onJih((tx) => tx.addOn.update({ where: { id: ADD_ON.mice }, data: { vatRateBp: 1200 } }))
      try {
        const own = await desk(body)
        expect(own.totalMinor).toBe(byList.totalMinor)
        expect(own.vat).toEqual([
          { rateBp: 2100, grossMinor: 30000, vatMinor: 5207 },
          { rateBp: 1200, grossMinor: 3000, vatMinor: 321 },
        ])
        expect(own.fingerprint).not.toBe(byList.fingerprint)
      } finally {
        await onJih((tx) => tx.addOn.update({ where: { id: ADD_ON.mice }, data: { vatRateBp: null } }))
      }
      expect((await desk(body)).fingerprint).toBe(byList.fingerprint)
    })

    it('accepts only add-ons offered online (400 ADD_ON_NOT_OFFERED); the desk accepts them', async () => {
      await onJih((tx) => tx.addOn.update({ where: { id: ADD_ON.mice }, data: { onlineEnabled: false } }))
      try {
        const body = squash('2026-11-02T08:00:00.000Z', { addOns: [{ addOnId: ADD_ON.mice, quantity: 1 }] })
        const online = await post(QUOTES, body, 'test-customer').expect(400)
        expect(online.body).toEqual({
          statusCode: 400,
          code: 'ADD_ON_NOT_OFFERED',
          message: 'The add-on is offered at the reception only.',
        })
        expect((await desk(body)).totalMinor).toBe(30000 + 3000)
      } finally {
        await onJih((tx) => tx.addOn.update({ where: { id: ADD_ON.mice }, data: { onlineEnabled: true } }))
      }
    })
  })

  describe(`[POST] ${DESK_QUOTES}`, () => {
    it('is reception and up: 401, 404 for a customer and a platform admin, 403 without 2FA', async () => {
      await expectStaffProtected(app, 'post', centreUrl('jih', DESK_QUOTES), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers sever's staff on jih with the unknown-route 404 (ADR-0016)", async () => {
      const res = await post(DESK_QUOTES, squash('2026-11-02T08:00:00.000Z'), 'test-sever-admin')
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('lets reception and the centre admin quote', async () => {
      const body = squash('2026-11-02T08:00:00.000Z')
      expect([(await desk(body)).totalMinor, (await desk(body, 'test-centre-admin')).totalMinor]).toEqual([
        30000, 30000,
      ])
    })

    describe('the seeded amounts (design §8, §9 T3 evidence)', () => {
      const forCustomer = { customerProfileId: PEOPLE_IDS.jihCustomer }
      const forEva = { customerProfileId: PEOPLE_IDS.evaSvobodova }
      it.each([
        [
          'test-customer Po 2. 11. 9:00 → Studenti 220',
          squash('2026-11-02T08:00:00.000Z', forCustomer),
          22000,
          ['Studenti'],
        ],
        [
          'test-customer Po 2. 11. 18:00 → Členové 320',
          squash('2026-11-02T17:00:00.000Z', forCustomer),
          32000,
          ['Členové'],
        ],
        ['a walk-in Út 17. 11. (holiday) 9:00 → 400', squash('2026-11-17T08:00:00.000Z'), 40000, ['Všichni']],
        ['Eva Po 28. 12. 9:00 → Studenti 220', squash('2026-12-28T08:00:00.000Z', forEva), 22000, ['Studenti']],
        ['Eva Po 4. 1. 2027 9:00 → expired, 300', squash('2027-01-04T08:00:00.000Z', forEva), 30000, ['Všichni']],
        [
          'Eva Pá 1. 1. 2027 9:00 → the holiday price 400',
          squash('2027-01-01T08:00:00.000Z', forEva),
          40000,
          ['Všichni'],
        ],
        [
          'a walk-in Út 3. 11. 9:00 Kurt 2 → 300',
          squash('2026-11-03T08:00:00.000Z', { resourceId: SQUASH_KURT_2 }),
          30000,
          ['Všichni'],
        ],
      ])('%s', async (_name, body, total, applied) => {
        const quote = await desk(body)
        expect({ total: quote.totalMinor, applied: quote.appliedGroups.map((g) => g.name) }).toEqual({ total, applied })
      })

      it('Review Focus 1: a walk-in Po 14:30–15:30 → 150 + 200 = 350 Kč, 60,74 Kč VAT', async () => {
        const quote = await desk(squash('2026-11-02T13:30:00.000Z'))
        expect({ ...amounts(quote), regular: quote.regularTotalMinor, vat: quote.vat }).toEqual({
          total: 35000,
          lines: [
            ['court_time', 30, 30000, 15000],
            ['court_time', 30, 40000, 20000],
          ],
          applied: ['Všichni'],
          regular: 35000,
          vat: [{ rateBp: 2100, grossMinor: 35000, vatMinor: 6074 }],
        })
      })

      it('Review Focus 2: Kurt 5 Út 3. 11. 10:00 is 250 Kč for Tenis and 200 Kč for Nohejbal', async () => {
        const hriste = (activityId: string) =>
          squash('2026-11-03T09:00:00.000Z', { activityId, resourceId: CATALOGUE_IDS.resources.hriste })
        const [tenis, nohejbal] = [await desk(hriste(ACT.tenis)), await desk(hriste(ACT.nohejbal))]
        expect([tenis.totalMinor, nohejbal.totalMinor]).toEqual([25000, 20000])
        expect(tenis.lines.map((line) => (line as unknown as { priceListId: string }).priceListId)).toEqual([
          PRICING_IDS.priceLists.tenisHriste,
        ])
      })

      it('Tenis Kurt 3 (indoor) Út 3. 11. 20:00–22:00 → 550 + 450 Kč', async () => {
        const body = squash('2026-11-03T19:00:00.000Z', {
          activityId: ACT.tenis,
          resourceId: TENIS_KURT_3,
          minutes: 120,
        })
        expect(amounts(await desk(body))).toEqual({
          total: 100000,
          lines: [
            ['court_time', 60, 55000, 55000],
            ['court_time', 60, 45000, 45000],
          ],
          applied: ['Všichni'],
        })
      })

      it.each([
        [
          '19:00–20:00 → 360 Kč + Osvětlení 50 Kč',
          '2027-06-07T17:00:00.000Z',
          [
            ['court_time', 60, 36000, 36000],
            ['surcharge', 60, 5000, 5000],
          ],
          41000,
        ],
        ['18:00–19:00 → 360 Kč, no surcharge', '2027-06-07T16:00:00.000Z', [['court_time', 60, 36000, 36000]], 36000],
      ])('Tenis Kurt 1 (clay, floodlit) Po 7. 6. 2027 %s', async (_name, startsAt, lines, total) => {
        const body = squash(startsAt, { activityId: ACT.tenis, resourceId: TENIS_KURT_1 })
        expect(amounts(await desk(body))).toEqual({ total, lines, applied: ['Všichni'] })
      })

      it('answers an unpriced slot with 200 and its reason, logging no warning: Tenis Kurt 1 Út 3. 11. 10:00 has no list', async () => {
        const warn = jest.spyOn(CustomLogger.prototype, 'warn')
        try {
          const body = squash('2026-11-03T09:00:00.000Z', { activityId: ACT.tenis, resourceId: TENIS_KURT_1 })
          const res = await post(DESK_QUOTES, { ...body, customerProfileId: null }).expect(200)
          expect(res.body).toEqual({ priced: false, reason: 'no_price_list', date: '2026-11-03', minute: 600 })
          expect(warn).not.toHaveBeenCalled()
        } finally {
          warn.mockRestore()
        }
      })

      it('names the first court without a price of several, a band gap as no_price_row', async () => {
        const courts = [SQUASH_KURT_1, SQUASH_KURT_2].map((resourceId) => ({ resourceId, addOns: [] }))
        const { resourceId: _single, addOns: _none, ...window } = squash('2026-11-02T22:00:00.000Z')
        const res = await post(DESK_QUOTES, { ...window, courts, customerProfileId: null }).expect(200)
        expect(res.body).toEqual({ priced: false, reason: 'no_price_row', date: '2026-11-02', minute: 1380 })
      })

      it('adds add-ons at the list rate: Zapůjčení rakety × 2 → 100 Kč', async () => {
        const body = squash('2026-11-02T08:00:00.000Z', { addOns: [{ addOnId: ADD_ON.raketa, quantity: 2 }] })
        expect(amounts(await desk(body))).toEqual({
          total: 40000,
          lines: [
            ['court_time', 60, 30000, 30000],
            ['add_on', undefined, 5000, 10000],
          ],
          applied: ['Všichni'],
        })
      })
    })

    it('prices a removed default-group price as unavailable, never as zero (no_price on a draft-like row)', async () => {
      // The default cell of the Squash 7–15 row disappears; Studenti still has one, a walk-in has none.
      const row = await onJih((tx) =>
        tx.priceCell.findFirstOrThrow({
          where: { groupId: defaultGroupId, amountMinor: 30000, row: { priceListId: PRICING_IDS.priceLists.squash } },
        }),
      )
      await onJih((tx) => tx.priceCell.delete({ where: { id: row.id } }))
      try {
        const body = { ...squash('2026-11-02T08:00:00.000Z'), customerProfileId: null }
        const res = await post(DESK_QUOTES, body).expect(200)
        expect(res.body).toEqual({ priced: false, reason: 'no_price', date: '2026-11-02', minute: 540 })
      } finally {
        await seedPricing(db)
      }
    })

    describe('several courts (reception-calendar G-R12)', () => {
      /** Monday 2 November 2026, 16:00 local: Squash costs 400 an hour for the default group. */
      const startsAt = '2026-11-02T15:00:00.000Z'
      const body = (ids: string[]) => ({
        activityId: ACT.squash,
        startsAt,
        minutes: 60,
        customerProfileId: null,
        courts: ids.map((resourceId) => ({ resourceId, addOns: [] })),
      })
      const single = (resourceId: string) => ({
        activityId: ACT.squash,
        resourceId,
        startsAt,
        minutes: 60,
        addOns: [],
        customerProfileId: null,
      })

      it('prices per court in display order, with the order total, summed VAT and one order fingerprint', async () => {
        const one = (await post(DESK_QUOTES, single(SQUASH_KURT_1)).expect(200)).body as DeskQuote
        const two = (await post(DESK_QUOTES, single(SQUASH_KURT_2)).expect(200)).body as DeskQuote
        const res = await post(DESK_QUOTES, body([SQUASH_KURT_2, SQUASH_KURT_1])).expect(200)
        const order = res.body as DeskQuote
        expect(order).toMatchObject({
          currency: 'CZK',
          totalMinor: one.totalMinor + two.totalMinor,
          regularTotalMinor: one.regularTotalMinor + two.regularTotalMinor,
          appliedGroups: one.appliedGroups,
          vat: [
            {
              rateBp: one.vat[0]?.rateBp,
              grossMinor: (one.vat[0]?.grossMinor ?? 0) + (two.vat[0]?.grossMinor ?? 0),
              vatMinor: (one.vat[0]?.vatMinor ?? 0) + (two.vat[0]?.vatMinor ?? 0),
            },
          ],
          courts: [
            { resourceId: SQUASH_KURT_1, totalMinor: one.totalMinor, fingerprint: one.fingerprint, lines: one.lines },
            { resourceId: SQUASH_KURT_2, totalMinor: two.totalMinor, fingerprint: two.fingerprint, lines: two.lines },
          ],
        })
        expect(order.lines).toEqual([...one.lines, ...two.lines])
        expect(order.slots).toEqual([...one.slots, ...two.slots])
        expect(order.fingerprint).toBe(
          orderFingerprint('CZK', [
            {
              resourceId: SQUASH_KURT_1,
              startsAt: new Date(startsAt),
              minutes: 60,
              fingerprint: one.fingerprint,
              totalMinor: one.totalMinor,
            },
            {
              resourceId: SQUASH_KURT_2,
              startsAt: new Date(startsAt),
              minutes: 60,
              fingerprint: two.fingerprint,
              totalMinor: two.totalMinor,
            },
          ]),
        )
        // The same courts named in another order are the same order.
        const again = await post(DESK_QUOTES, body([SQUASH_KURT_1, SQUASH_KURT_2])).expect(200)
        expect((again.body as DeskQuote).fingerprint).toBe(order.fingerprint)
      })

      it('the single form keeps its fingerprint and lists its one court; one court in courts equals it', async () => {
        const res = await post(DESK_QUOTES, single(SQUASH_KURT_1)).expect(200)
        const quote = res.body as DeskQuote
        expect(quote.courts).toEqual([
          {
            resourceId: SQUASH_KURT_1,
            totalMinor: quote.totalMinor,
            fingerprint: quote.fingerprint,
            lines: quote.lines,
          },
        ])
        const courts = await post(DESK_QUOTES, body([SQUASH_KURT_1])).expect(200)
        expect((courts.body as DeskQuote).fingerprint).toBe(quote.fingerprint)
      })

      it('rejects courts beside the single form, an empty list and duplicates; a foreign court is 404', async () => {
        const valid = body([SQUASH_KURT_1, SQUASH_KURT_2])
        const both = 'courts must be sent without resourceId and addOns.'
        expect((await post(DESK_QUOTES, { ...valid, resourceId: SQUASH_KURT_1 }).expect(400)).body).toEqual(
          invalid([both]),
        )
        expect((await post(DESK_QUOTES, { ...valid, addOns: [] }).expect(400)).body).toEqual(invalid([both]))
        expect((await post(DESK_QUOTES, body([])).expect(400)).body).toEqual(
          invalid(['courts must contain at least 1 elements']),
        )
        expect((await post(DESK_QUOTES, body([SQUASH_KURT_1, SQUASH_KURT_1])).expect(400)).body).toEqual(
          invalid(["All courts's elements must be unique"]),
        )
        const foreign = await post(DESK_QUOTES, body([SQUASH_KURT_1, CATALOGUE_IDS.resources.severCourt1]))
        expect(foreign.status).toBe(404)
      })
    })

    describe('validation', () => {
      it('rejects an empty body with every message', async () => {
        const res = await post(DESK_QUOTES, {}).expect(400)
        expect(res.body).toEqual(
          invalid([
            'customerProfileId must be a UUID',
            'activityId must be a UUID',
            'resourceId must be a UUID',
            'startsAt and its end must lie in the years 2000-2100.',
            'startsAt must name its offset (Z or ±hh:mm).',
            'startsAt must be a valid ISO 8601 date string',
            'minutes must not be greater than 480',
            'minutes must not be less than 1',
            'minutes must be an integer number',
            "All addOns's elements must be unique",
            'addOns must contain no more than 30 elements',
            'addOns must be an array',
          ]),
        )
      })

      it('rejects unknown properties and client amounts (whitelist, XC-8)', async () => {
        const body = {
          ...squash('2026-11-02T08:00:00.000Z'),
          customerProfileId: null,
          id: 1,
          centreId: 1,
          totalMinor: 1,
        }
        const res = await post(DESK_QUOTES, body).expect(400)
        expect(res.body).toEqual(
          invalid([
            'property id should not exist',
            'property centreId should not exist',
            'property totalMinor should not exist',
          ]),
        )
      })

      it.each([
        ['more than 480 minutes', { minutes: 510 }, ['minutes must not be greater than 480']],
        [
          'a local time without an offset',
          { startsAt: '2026-11-02T09:00:00' },
          ['startsAt must name its offset (Z or ±hh:mm).'],
        ],
        [
          'a quantity over 20',
          { addOns: [{ addOnId: ADD_ON.raketa, quantity: 21 }] },
          ['addOns.0.quantity must not be greater than 20'],
        ],
        [
          'the same add-on twice',
          {
            addOns: [
              { addOnId: ADD_ON.raketa, quantity: 1 },
              { addOnId: ADD_ON.raketa, quantity: 1 },
            ],
          },
          ["All addOns's elements must be unique"],
        ],
        ['a missing customerProfileId', { customerProfileId: undefined }, ['customerProfileId must be a UUID']],
      ])('rejects %s', async (_name, overrides, details) => {
        const body = { ...squash('2026-11-02T08:00:00.000Z'), customerProfileId: null, ...overrides }
        expect((await post(DESK_QUOTES, body).expect(400)).body).toEqual(invalid(details))
      })

      it.each([
        [
          '45 minutes of 30-minute Squash slots',
          squash('2026-11-02T08:00:00.000Z', { minutes: 45 }),
          400,
          'INVALID_BOOKING_LENGTHS',
          'The length must be a multiple of the 30-minute slot.',
        ],
        [
          'a start off the whole minute',
          squash('2026-11-02T08:00:30.000Z'),
          400,
          'INVALID_TIME_WINDOW',
          'The start must be on a whole minute.',
        ],
        [
          'a Tenis court for Squash',
          squash('2026-11-02T08:00:00.000Z', { resourceId: TENIS_KURT_1 }),
          400,
          'RESOURCE_NOT_FOR_ACTIVITY',
          'The resource does not serve this activity.',
        ],
        [
          'a Tenis add-on on Squash',
          squash('2026-11-02T08:00:00.000Z', { addOns: [{ addOnId: KOSIK, quantity: 1 }] }),
          400,
          'ADD_ON_NOT_OFFERED',
          'The add-on is not offered for this activity.',
        ],
      ])('answers %s', async (_name, body, status, code, message) => {
        const res = await post(DESK_QUOTES, { ...body, customerProfileId: null })
        expect({ status: res.status, body: res.body }).toEqual({ status, body: { statusCode: status, code, message } })
      })

      const archive = (kind: 'activity' | 'resource' | 'addOn', id: string, archivedAt: Date | null) =>
        onJih(async (tx) => {
          if (kind === 'activity') await tx.activity.update({ where: { id }, data: { archivedAt } })
          else if (kind === 'resource') await tx.resource.update({ where: { id }, data: { archivedAt } })
          else await tx.addOn.update({ where: { id }, data: { archivedAt } })
        })
      it.each([
        ['activity', 'activity' as const, ACT.squash, {}, 'The activity is archived.'],
        ['resource', 'resource' as const, SQUASH_KURT_2, { resourceId: SQUASH_KURT_2 }, 'The resource is archived.'],
        [
          'add-on',
          'addOn' as const,
          ADD_ON.raketa,
          { addOns: [{ addOnId: ADD_ON.raketa, quantity: 1 }] },
          'The add-on is archived.',
        ],
      ])('answers 409 CATALOGUE_ITEM_ARCHIVED for an archived %s', async (_name, kind, id, overrides, message) => {
        await archive(kind, id, new Date())
        try {
          const res = await post(DESK_QUOTES, {
            ...squash('2026-11-02T08:00:00.000Z', overrides),
            customerProfileId: null,
          })
          expect({ status: res.status, body: res.body }).toEqual({
            status: 409,
            body: { statusCode: 409, code: 'CATALOGUE_ITEM_ARCHIVED', message },
          })
        } finally {
          await archive(kind, id, null)
        }
      })

      const YEARS = 'startsAt and its end must lie in the years 2000-2100.'
      it.each([
        ['a start in year 9999', { startsAt: '9999-12-31T23:00:00Z' }],
        ['a start before 2000', { startsAt: '1999-12-31T22:00:00Z' }],
        ['an end past 2100', { startsAt: '2100-12-31T23:00:00Z', minutes: 120 }],
      ])('rejects %s with 400, never a 500', async (_name, overrides) => {
        const body = { ...squash('2026-11-02T08:00:00.000Z', overrides), customerProfileId: null }
        expect((await post(DESK_QUOTES, body).expect(400)).body).toEqual(invalid([YEARS]))
      })

      it('accepts the last bookable hour of 2100', async () => {
        const res = await post(DESK_QUOTES, { ...squash('2100-12-31T22:00:00Z'), customerProfileId: null })
        expect({ status: res.status, priced: res.body.priced }).toEqual({ status: 200, priced: false })
      })

      it("fails loudly (500), never as 'no price', when the centre has no default group", async () => {
        await onJih((tx) => tx.customerGroup.update({ where: { id: defaultGroupId }, data: { joinRule: 'manual' } }))
        try {
          const res = await post(DESK_QUOTES, { ...squash('2026-11-02T08:00:00.000Z'), customerProfileId: null })
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 500, code: 'INTERNAL' })
        } finally {
          await onJih((tx) =>
            tx.customerGroup.update({ where: { id: defaultGroupId }, data: { joinRule: 'automatic' } }),
          )
        }
      })
    })

    describe('XC-3: unknown and foreign ids answer 404', () => {
      const base = { ...squash('2026-11-02T08:00:00.000Z'), customerProfileId: null }
      it.each([
        ['activityId', { activityId: ACT.severTennis }],
        ['resourceId', { resourceId: CATALOGUE_IDS.resources.severCourt1 }],
        ['addOnId', { addOns: [{ addOnId: SEVER_ADD_ON, quantity: 1 }] }],
        ['customerProfileId', { customerProfileId: SEVER_PROFILE }],
      ])("sever's %s on jih", async (_field, overrides) => {
        await expectForeignCentre404(app, 'post', centreUrl('jih', DESK_QUOTES), { ...base, ...overrides })
      })

      it('an unknown activity id', async () => {
        const res = await post(DESK_QUOTES, { ...base, activityId: UNKNOWN_ID }).expect(404)
        expect(res.body).toEqual(RECORD_NOT_FOUND)
      })
    })
  })
  describe('priceSlots (customer-booking T2)', () => {
    const priceSlots = async (body: PriceSlotsBody) =>
      (await request(app.getHttpServer()).post(centreUrl('jih', PRICE_SLOTS_PROBE)).send(body).expect(200))
        .body as Record<string, Record<string, number | null>>
    // Po 2026-11-02: 9:00 in the 7–15 band, 14:30 runs into 15–22 for an hour, 18:30 in 15–22.
    const MON_0900 = '2026-11-02T08:00:00.000Z'
    const MON_1430 = '2026-11-02T13:30:00.000Z'
    const MON_1830 = '2026-11-02T17:30:00.000Z'
    const squashSlots = (customerProfileId: string | null, minutes?: number): PriceSlotsBody => ({
      activityId: ACT.squash,
      date: '2026-11-02',
      resources: [
        { id: SQUASH_KURT_1, slotStarts: [MON_0900, MON_1830] },
        { id: SQUASH_KURT_2, slotStarts: [MON_1430] },
      ],
      customerProfileId,
      ...(minutes === undefined ? {} : { minutes }),
    })

    it('prices one slot per start for a guest by the default group (Všichni 300 / 400 per hour)', async () => {
      expect(await priceSlots(squashSlots(null))).toEqual({
        [SQUASH_KURT_1]: { [MON_0900]: 15000, [MON_1830]: 20000 },
        [SQUASH_KURT_2]: { [MON_1430]: 15000 },
      })
    })

    it("prices for the profile's groups: Studenti 220 before 15:00, Členové 320 after", async () => {
      expect(await priceSlots(squashSlots(PEOPLE_IDS.jihCustomer))).toEqual({
        [SQUASH_KURT_1]: { [MON_0900]: 11000, [MON_1830]: 16000 },
        [SQUASH_KURT_2]: { [MON_1430]: 11000 },
      })
    })

    it('prices a longer length from each start, across a band boundary', async () => {
      expect(await priceSlots(squashSlots(PEOPLE_IDS.jihCustomer, 60))).toEqual({
        [SQUASH_KURT_1]: { [MON_0900]: 22000, [MON_1830]: 32000 },
        // 14:30–15:00 as Studenti (110) + 15:00–15:30 as Členové (160).
        [SQUASH_KURT_2]: { [MON_1430]: 27000 },
      })
    })

    it('answers null for a time without a price, and empty maps without starts', async () => {
      const badminton = court(7)
      expect(
        await priceSlots({
          activityId: ACT.badminton,
          date: '2026-11-02',
          resources: [{ id: badminton, slotStarts: [MON_0900] }],
          customerProfileId: null,
        }),
      ).toEqual({ [badminton]: { [MON_0900]: null } })
      expect(await priceSlots({ ...squashSlots(null), resources: [{ id: SQUASH_KURT_1, slotStarts: [] }] })).toEqual({
        [SQUASH_KURT_1]: {},
      })
    })

    it("answers 404 for a resource it cannot see (sever's court on jih), never a 500", async () => {
      const res = await request(app.getHttpServer())
        .post(centreUrl('jih', PRICE_SLOTS_PROBE))
        .send({
          ...squashSlots(null),
          resources: [{ id: CATALOGUE_IDS.resources.severCourt1, slotStarts: [MON_0900] }],
        })
        .expect(404)
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'A resource of the slot prices was not found.',
      })
    })
  })
})
