import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { fingerprintOf } from '../../src/pricing/engine/fingerprint'
import { quote } from '../../src/pricing/engine/pricing.engine'
import type { PricingConfig, PricingList, QuoteLine, QuoteRequest } from '../../src/pricing/engine/pricing.types'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/pricing-engine-probe'

/** A list as JSON carries it: cells as an object instead of a Map. */
type ListJson = Omit<PricingList, 'rows'> & {
  rows: (Omit<PricingList['rows'][number], 'cells'> & { cells: Record<string, number> })[]
}
type ConfigJson = Omit<PricingConfig, 'publicHolidays' | 'priceLists'> & {
  publicHolidays: string[]
  priceLists: ListJson[]
}
interface MembershipJson {
  groupId: string
  validFrom: string
  validUntil: string | null
  revokedAt: string | null
}
interface ProbeBody {
  config: ConfigJson
  request: Omit<QuoteRequest, 'startsAt' | 'customer'> & { startsAt: string; memberships: MembershipJson[] }
  now: string
}

/** Spec-local: the pure engine behind an HTTP probe, fed fixture configs as JSON (the local-time spec's pattern). */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class PricingEngineProbeController {
  /** `fingerprintOf` over lines exactly as posted (their key order included). */
  @Post('fingerprint')
  @HttpCode(200)
  fingerprint(@Body() body: { lines: QuoteLine[]; totalMinor: number }) {
    return { fingerprint: fingerprintOf('CZK', body.lines, body.totalMinor) }
  }

  @Post()
  @HttpCode(200)
  quote(@Body() body: ProbeBody) {
    const config: PricingConfig = {
      ...body.config,
      publicHolidays: new Set(body.config.publicHolidays),
      priceLists: body.config.priceLists.map((list) => ({
        ...list,
        rows: list.rows.map((row) => ({ ...row, cells: new Map(Object.entries(row.cells)) })),
      })),
    }
    const { memberships, startsAt, ...rest } = body.request
    return quote(
      config,
      {
        ...rest,
        startsAt: new Date(startsAt),
        customer: {
          memberships: memberships.map((m) => ({
            ...m,
            revokedAt: m.revokedAt === null ? null : new Date(m.revokedAt),
          })),
        },
      },
      new Date(body.now),
    )
  }
}

@Module({ controllers: [PricingEngineProbeController] })
class PricingEngineProbeModule {}

// --- Fixtures: a Squash-like centre (design §8), Prague (UTC+1 in November, UTC+2 before 2026-10-25 3:00). ---

const DEFAULT = 'g0-vsichni'
const STUDENTI = 'g1-studenti'
const CLENOVE = 'g2-clenove'
const NOW = '2026-10-30T09:00:00.000Z'
const H = (hour: number) => hour * 60
const WEEKDAYS = [1, 2, 3, 4, 5]
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]

const row = (weekdays: number[], from: number, to: number, cells: Record<string, number>, publicHoliday = false) => ({
  id: `row-${weekdays.join('')}${publicHoliday ? 'h' : ''}-${String(from)}`,
  weekdays,
  publicHoliday,
  startMinute: H(from),
  endMinute: H(to),
  cells,
})

const list = (overrides: Partial<ListJson> = {}): ListJson => ({
  id: 'list-squash',
  validFrom: '2026-09-01',
  validTo: '2027-08-31',
  unit: 'per_hour',
  vatRateBp: 2100,
  surfaceFilter: null,
  indoorFilter: null,
  rows: [
    row(WEEKDAYS, 7, 15, { [DEFAULT]: 30000, [STUDENTI]: 22000, [CLENOVE]: 24000 }),
    row(WEEKDAYS, 15, 22, { [DEFAULT]: 40000, [CLENOVE]: 32000 }),
    row([6, 7], 8, 22, { [DEFAULT]: 36000, [CLENOVE]: 30000 }),
    row([], 0, 24, { [DEFAULT]: 40000, [CLENOVE]: 32000 }, true),
  ],
  surcharges: [],
  ...overrides,
})

const config = (overrides: Partial<ConfigJson> = {}): ConfigJson => ({
  timezone: 'Europe/Prague',
  currency: 'CZK',
  activity: { id: 'act-squash', slotMinutes: 30 },
  resource: { id: 'res-kurt-1', surface: 'wood', indoor: true, floodlights: false },
  publicHolidays: ['2026-11-17', '2027-01-01'],
  priceLists: [list()],
  groups: [
    { id: CLENOVE, sortOrder: 2, isDefault: false },
    { id: DEFAULT, sortOrder: 0, isDefault: true },
    { id: STUDENTI, sortOrder: 1, isDefault: false },
  ],
  addOns: [],
  discounts: [],
  ...overrides,
})

const membership = (
  groupId: string,
  validFrom: string,
  validUntil: string | null,
  revokedAt: string | null = null,
) => ({
  groupId,
  validFrom,
  validUntil,
  revokedAt,
})
/** test-customer's jih memberships (design §8). */
const CUSTOMER_STUDENTI = membership(STUDENTI, '2026-09-01', '2027-06-30')
const CUSTOMER = [CUSTOMER_STUDENTI, membership(CLENOVE, '2026-01-01', null)]

interface Ask {
  startsAt: string
  minutes: number
  memberships?: MembershipJson[]
  addOns?: { addOnId: string; quantity: number }[]
  config?: ConfigJson
  now?: string
}

describe('Pricing engine (design §6, ADR-0043)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [PricingEngineProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const ask = async (q: Ask) => {
    const body: ProbeBody = {
      config: q.config ?? config(),
      request: {
        startsAt: q.startsAt,
        minutes: q.minutes,
        addOns: q.addOns ?? [],
        memberships: q.memberships ?? [],
        bookingKind: 'single',
      },
      now: q.now ?? NOW,
    }
    const res = await request(app.getHttpServer()).post(centreUrl('jih', PROBE_PATH)).send(body).expect(200)
    return res.body as {
      ok: boolean
      quote: {
        totalMinor: number
        regularTotalMinor: number
        appliedGroupIds: string[]
        lines: Record<string, unknown>[]
        vat: unknown[]
        slots: unknown[]
        fingerprint: string
        quotedAt: string
        trace: Record<string, unknown>
      }
    }
  }

  /** Court-time lines as `[groupId, minutes, unitPriceMinor, amountMinor]`, the shape most cases compare. */
  const courtTime = (lines: Record<string, unknown>[]) =>
    lines
      .filter((line) => line.kind === 'court_time')
      .map((line) => [line.groupId, line.minutes, line.unitPriceMinor, line.amountMinor])

  describe('Review Focus 1, PRC-5: a booking across two bands is priced per slot and the lines sum', () => {
    it('prices Po 14:00–16:00 across the 15:00 boundary as 300 + 400 Kč, every field', async () => {
      const { ok, quote: q } = await ask({ startsAt: '2026-11-02T13:00:00.000Z', minutes: 120 })
      expect(ok).toBe(true)
      const band = (startMinute: number, endMinute: number) => ({
        weekdays: WEEKDAYS,
        publicHoliday: false,
        startMinute,
        endMinute,
      })
      const lines = [
        {
          kind: 'court_time',
          priceListId: 'list-squash',
          priceRowId: 'row-12345-7',
          groupId: DEFAULT,
          band: band(420, 900),
          startsAt: '2026-11-02T13:00:00.000Z',
          endsAt: '2026-11-02T14:00:00.000Z',
          minutes: 60,
          unit: 'per_hour',
          unitPriceMinor: 30000,
          amountMinor: 30000,
          vatRateBp: 2100,
        },
        {
          kind: 'court_time',
          priceListId: 'list-squash',
          priceRowId: 'row-12345-15',
          groupId: DEFAULT,
          band: band(900, 1320),
          startsAt: '2026-11-02T14:00:00.000Z',
          endsAt: '2026-11-02T15:00:00.000Z',
          minutes: 60,
          unit: 'per_hour',
          unitPriceMinor: 40000,
          amountMinor: 40000,
          vatRateBp: 2100,
        },
      ]
      const slot = (start: string, end: string, minute: number, rowId: string, cellMinor: number) => ({
        trace: {
          startsAt: `2026-11-02T${start}:00.000Z`,
          date: '2026-11-02',
          minute,
          priceListId: 'list-squash',
          priceRowId: rowId,
          groupId: DEFAULT,
          cellMinor,
        },
        quote: {
          startsAt: `2026-11-02T${start}:00.000Z`,
          endsAt: `2026-11-02T${end}:00.000Z`,
          amountMinor: cellMinor / 2,
          groupId: DEFAULT,
        },
      })
      const slots = [
        slot('13:00', '13:30', 840, 'row-12345-7', 30000),
        slot('13:30', '14:00', 870, 'row-12345-7', 30000),
        slot('14:00', '14:30', 900, 'row-12345-15', 40000),
        slot('14:30', '15:00', 930, 'row-12345-15', 40000),
      ]
      const vat = [{ rateBp: 2100, grossMinor: 70000, vatMinor: 12149 }]
      expect(q).toEqual({
        currency: 'CZK',
        totalMinor: 70000,
        regularTotalMinor: 70000,
        lines,
        vat,
        slots: slots.map((s) => s.quote),
        appliedGroupIds: [DEFAULT],
        trace: {
          v: 1,
          quotedAt: NOW,
          timezone: 'Europe/Prague',
          currency: 'CZK',
          activityId: 'act-squash',
          resource: { id: 'res-kurt-1', surface: 'wood', indoor: true, floodlights: false },
          holidays: [],
          memberships: [],
          slots: slots.map((s) => s.trace),
          surcharges: [],
          addOns: [],
          lines,
          totals: { totalMinor: 70000, regularTotalMinor: 70000, vat },
        },
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        quotedAt: NOW,
      })
    })

    it('prices Po 14:30–15:30 as 150 + 200 = 350 Kč with 60,74 Kč VAT (PRC-5, §6.3)', async () => {
      const { quote: q } = await ask({ startsAt: '2026-11-02T13:30:00.000Z', minutes: 60 })
      expect(courtTime(q.lines)).toEqual([
        [DEFAULT, 30, 30000, 15000],
        [DEFAULT, 30, 40000, 20000],
      ])
      expect({ total: q.totalMinor, vat: q.vat }).toEqual({
        total: 35000,
        vat: [{ rateBp: 2100, grossMinor: 35000, vatMinor: 6074 }],
      })
    })
  })

  describe('Review Focus 3, PRC-4: the lowest price over the eligible groups', () => {
    it.each([
      ['Po 9:00, Studenti and Členové: Studenti 220', '2026-11-02T08:00:00.000Z', CUSTOMER, STUDENTI, 22000],
      [
        'Po 18:00, Studenti and Členové: Členové 320 (Studenti has no cell)',
        '2026-11-02T17:00:00.000Z',
        CUSTOMER,
        CLENOVE,
        32000,
      ],
      [
        'Po 18:00, Studenti only: the empty cell is the default price, the tie goes to the default',
        '2026-11-02T17:00:00.000Z',
        [CUSTOMER_STUDENTI],
        DEFAULT,
        40000,
      ],
      ['Po 9:00, a walk-in: the default group alone', '2026-11-02T08:00:00.000Z', [], DEFAULT, 30000],
    ])('%s', async (_name, startsAt, memberships, groupId, amount) => {
      const { quote: q } = await ask({ startsAt, minutes: 60, memberships })
      expect({ lines: courtTime(q.lines), applied: q.appliedGroupIds }).toEqual({
        lines: [[groupId, 60, amount, amount]],
        applied: [groupId],
      })
    })

    it('breaks ties: the default group before any equal group, then the lower sortOrder', async () => {
      const tie = config({
        priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: 30000, [STUDENTI]: 30000, [CLENOVE]: 30000 })] })],
      })
      const withDefault = await ask({
        startsAt: '2026-11-02T08:00:00.000Z',
        minutes: 60,
        memberships: CUSTOMER,
        config: tie,
      })
      const groupsTie = config({
        priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: 30000, [STUDENTI]: 25000, [CLENOVE]: 25000 })] })],
      })
      const betweenGroups = await ask({
        startsAt: '2026-11-02T08:00:00.000Z',
        minutes: 60,
        memberships: CUSTOMER,
        config: groupsTie,
      })
      expect([courtTime(withDefault.quote.lines), courtTime(betweenGroups.quote.lines)]).toEqual([
        [[DEFAULT, 60, 30000, 30000]],
        [[STUDENTI, 60, 25000, 25000]],
      ])
    })

    it('keeps the regular price beside the customer price: the desk\'s "Běžná cena"', async () => {
      const { quote: q } = await ask({ startsAt: '2026-11-02T08:00:00.000Z', minutes: 60, memberships: CUSTOMER })
      expect({ total: q.totalMinor, regular: q.regularTotalMinor }).toEqual({ total: 22000, regular: 30000 })
    })
  })

  describe('membership validity on the date of play (ERD Choice 37) and revocation before now', () => {
    const eva = [membership(STUDENTI, '2026-09-01', '2026-12-31')]
    it.each([
      ['Eva Po 28. 12. 2026 9:00: Studenti', '2026-12-28T08:00:00.000Z', eva, NOW, STUDENTI, 22000],
      ['Eva Po 4. 1. 2027 9:00: expired, the default price', '2027-01-04T08:00:00.000Z', eva, NOW, DEFAULT, 30000],
      [
        'a membership from 2027 does not count in 2026',
        '2026-12-28T08:00:00.000Z',
        [membership(STUDENTI, '2027-01-01', null)],
        NOW,
        DEFAULT,
        30000,
      ],
      [
        'revoked before now: it no longer counts',
        '2026-12-28T08:00:00.000Z',
        [membership(STUDENTI, '2026-09-01', null, '2026-10-30T08:59:00.000Z')],
        NOW,
        DEFAULT,
        30000,
      ],
      [
        'revoked after now: it still counts',
        '2026-12-28T08:00:00.000Z',
        [membership(STUDENTI, '2026-09-01', null, '2026-10-30T09:01:00.000Z')],
        NOW,
        STUDENTI,
        22000,
      ],
    ])('%s', async (_name, startsAt, memberships, now, groupId, amount) => {
      const { quote: q } = await ask({ startsAt, minutes: 60, memberships, now })
      expect(courtTime(q.lines)).toEqual([[groupId, 60, amount, amount]])
    })

    it('judges each slot by its own date: a membership ending on 31. 12. covers the slot before midnight only', async () => {
      const night = config({
        activity: { id: 'act-night', slotMinutes: 60 },
        priceLists: [list({ rows: [row(EVERY_DAY, 0, 24, { [DEFAULT]: 10000, [STUDENTI]: 6000 })] })],
        publicHolidays: [],
      })
      const { quote: q } = await ask({
        startsAt: '2026-12-31T22:00:00.000Z',
        minutes: 120,
        memberships: eva,
        config: night,
      })
      expect(courtTime(q.lines)).toEqual([
        [STUDENTI, 60, 6000, 6000],
        [DEFAULT, 60, 10000, 10000],
      ])
    })
  })

  describe('Review Focus 5: public holidays and the DST night', () => {
    it.each([
      ['Út 17. 11. 2026 9:00, a walk-in: the holiday row', [], DEFAULT, 40000],
      [
        'Út 17. 11. 2026 9:00, test-customer: the holiday row has no Studenti cell, Členové 320',
        CUSTOMER,
        CLENOVE,
        32000,
      ],
    ])('%s', async (_name, memberships, groupId, amount) => {
      const { quote: q } = await ask({ startsAt: '2026-11-17T08:00:00.000Z', minutes: 60, memberships })
      expect({ lines: courtTime(q.lines), holidays: q.trace.holidays }).toEqual({
        lines: [[groupId, 60, amount, amount]],
        holidays: ['2026-11-17'],
      })
    })

    it('falls back to the weekday rows on a holiday when the list has no holiday rows', async () => {
      const noHolidayRows = config({ priceLists: [list({ rows: list().rows.filter((r) => !r.publicHoliday) })] })
      const { quote: q } = await ask({ startsAt: '2026-11-17T08:00:00.000Z', minutes: 60, config: noHolidayRows })
      expect(courtTime(q.lines)).toEqual([[DEFAULT, 60, 30000, 30000]])
    })

    const night = config({
      activity: { id: 'act-night', slotMinutes: 60 },
      priceLists: [
        list({
          rows: [row([6], 0, 24, { [DEFAULT]: 12000 }), row([7], 0, 24, { [DEFAULT]: 10000 })],
        }),
      ],
      publicHolidays: [],
    })

    it('prices the 25-hour night of 2026-10-25 by real minutes: 2:00 CEST and 2:00 CET are two slots of one line', async () => {
      const { quote: q } = await ask({ startsAt: '2026-10-25T00:00:00.000Z', minutes: 120, config: night })
      expect({
        lines: courtTime(q.lines),
        slots: q.slots,
        traced: (q.trace.slots as Record<string, unknown>[]).map((s) => [s.startsAt, s.date, s.minute]),
      }).toEqual({
        lines: [[DEFAULT, 120, 10000, 20000]],
        slots: [
          {
            startsAt: '2026-10-25T00:00:00.000Z',
            endsAt: '2026-10-25T01:00:00.000Z',
            amountMinor: 10000,
            groupId: DEFAULT,
          },
          {
            startsAt: '2026-10-25T01:00:00.000Z',
            endsAt: '2026-10-25T02:00:00.000Z',
            amountMinor: 10000,
            groupId: DEFAULT,
          },
        ],
        traced: [
          ['2026-10-25T00:00:00.000Z', '2026-10-25', 120],
          ['2026-10-25T01:00:00.000Z', '2026-10-25', 120],
        ],
      })
    })

    it("crosses midnight: So 31. 10. 23:00–Ne 1:00 takes Saturday's and Sunday's rows", async () => {
      const { quote: q } = await ask({ startsAt: '2026-10-31T22:00:00.000Z', minutes: 120, config: night })
      expect(courtTime(q.lines)).toEqual([
        [DEFAULT, 60, 12000, 12000],
        [DEFAULT, 60, 10000, 10000],
      ])
    })
  })

  describe('precedence 1–3: a missing price names its reason, date and minute ("Bez ceny")', () => {
    const noDefaultCell = config({ priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [STUDENTI]: 22000 })] })] })
    it.each([
      [
        'no list valid on the date',
        '2027-09-06T07:00:00.000Z',
        config(),
        { reason: 'no_price_list', date: '2027-09-06', minute: 540 },
      ],
      [
        'no list matching the resource',
        '2026-11-02T08:00:00.000Z',
        config({ priceLists: [list({ indoorFilter: false })] }),
        { reason: 'no_price_list', date: '2026-11-02', minute: 540 },
      ],
      [
        'no row for the minute (Po 6:00)',
        '2026-11-02T05:00:00.000Z',
        config(),
        { reason: 'no_price_row', date: '2026-11-02', minute: 360 },
      ],
      [
        'the second slot leaves the bands (Po 21:30–22:30)',
        '2026-11-02T20:30:00.000Z',
        config(),
        { reason: 'no_price_row', date: '2026-11-02', minute: 1320 },
      ],
      [
        'no cell for the default group (a draft)',
        '2026-11-02T08:00:00.000Z',
        noDefaultCell,
        { reason: 'no_price', date: '2026-11-02', minute: 540 },
      ],
    ])('%s', async (_name, startsAt, cfg, outcome) => {
      expect(await ask({ startsAt, minutes: 60, config: cfg })).toEqual({ ok: false, ...outcome })
    })
  })

  describe('precedence 1: the most specific matching list wins (ERD Choice 39)', () => {
    const byFilter = (
      id: string,
      amount: number,
      surfaceFilter: ListJson['surfaceFilter'],
      indoorFilter: boolean | null,
    ) => list({ id, surfaceFilter, indoorFilter, rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: amount })] })
    const any = byFilter('l-any', 10000, null, null)
    const all = [
      any,
      byFilter('l-indoor', 20000, null, true),
      byFilter('l-wood', 30000, 'wood', null),
      byFilter('l-wood-indoor', 40000, 'wood', true),
    ]
    it.each([
      ['surface + indoor beats everything', all, 'l-wood-indoor'],
      ['surface beats indoor', all.slice(0, 3), 'l-wood'],
      ['indoor beats none', all.slice(0, 2), 'l-indoor'],
      ['a filter that does not match is skipped', [any, byFilter('l-clay', 50000, 'clay', null)], 'l-any'],
    ])('%s', async (_name, priceLists, priceListId) => {
      const { quote: q } = await ask({
        startsAt: '2026-11-02T08:00:00.000Z',
        minutes: 60,
        config: config({ priceLists }),
      })
      expect(q.lines.map((line) => line.priceListId)).toEqual([priceListId])
    })
  })

  describe('line units and rounding (§6.1 step 4, §6.3)', () => {
    it('prices per slot: 90 minutes of 50 Kč slots is 150 Kč', async () => {
      const perSlot = config({
        priceLists: [list({ unit: 'per_slot', rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: 5000 })] })],
      })
      const { quote: q } = await ask({ startsAt: '2026-11-02T08:00:00.000Z', minutes: 90, config: perSlot })
      expect(q.lines.map((line) => [line.unit, line.minutes, line.unitPriceMinor, line.amountMinor])).toEqual([
        ['per_slot', 90, 5000, 15000],
      ])
    })

    it.each([
      ['225 Kč/h × 15 min = 56,25 Kč: no whole-crown rounding', 22500, 15, 5625, [5625]],
      ['100,01 Kč/h × 30 min = 50,005 → 50,01 Kč (half up)', 10001, 30, 5001, [2501, 2500]],
      [
        '100,01 Kč/h × 45 min rounds once per line: 75,0075 → 75,01, not 3 × 25,00',
        10001,
        45,
        7501,
        [2501, 2500, 2500],
      ],
    ])('%s', async (_name, cell, minutes, amount, shares) => {
      const fine = config({
        activity: { id: 'act-fine', slotMinutes: 15 },
        priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: cell })] })],
      })
      const { quote: q } = await ask({ startsAt: '2026-11-02T08:00:00.000Z', minutes, config: fine })
      expect({
        amounts: q.lines.map((line) => line.amountMinor),
        shares: (q.slots as { amountMinor: number }[]).map((s) => s.amountMinor),
      }).toEqual({ amounts: [amount], shares })
    })
  })

  describe('surcharges (PRC-6, §6.2 step 2): the same for every group', () => {
    const floodlit = (unit: 'per_hour' | 'per_booking', amountMinor: number, id: number) => ({
      id,
      name: unit === 'per_hour' ? 'Osvětlení' : 'Úklid',
      amountMinor,
      unit,
      weekdays: EVERY_DAY,
      publicHoliday: false,
      fromMinute: H(19),
      toMinute: H(22),
      appliesIndoor: false,
      appliesFloodlit: true,
      appliesSurface: 'clay' as const,
    })
    const tennis = (resource: ConfigJson['resource']) =>
      config({
        activity: { id: 'act-tenis', slotMinutes: 60 },
        resource,
        priceLists: [
          list({
            id: 'list-leto',
            surfaceFilter: 'clay',
            indoorFilter: false,
            rows: [row(WEEKDAYS, 17, 22, { [DEFAULT]: 36000, [CLENOVE]: 30000 })],
            surcharges: [floodlit('per_hour', 5000, 7), floodlit('per_booking', 2000, 8)],
          }),
        ],
      })
    const kurt1 = { id: 'res-kurt-1', surface: 'clay' as const, indoor: false, floodlights: true }

    it.each([
      ['a walk-in', []],
      ['a member (Členové pay less court time, the same surcharges)', CUSTOMER],
    ])(
      'Po 7. 6. 2027 18:00–20:00 on a floodlit clay court, %s: 50 Kč for the one hour after 19:00 and 20 Kč once',
      async (_name, memberships) => {
        const { quote: q } = await ask({
          startsAt: '2027-06-07T16:00:00.000Z',
          minutes: 120,
          memberships,
          config: tennis(kurt1),
        })
        expect(q.lines.filter((line) => line.kind === 'surcharge')).toEqual([
          {
            kind: 'surcharge',
            priceListId: 'list-leto',
            surchargeId: 7,
            name: 'Osvětlení',
            unit: 'per_hour',
            minutes: 60,
            unitPriceMinor: 5000,
            amountMinor: 5000,
            vatRateBp: 2100,
          },
          {
            kind: 'surcharge',
            priceListId: 'list-leto',
            surchargeId: 8,
            name: 'Úklid',
            unit: 'per_booking',
            minutes: null,
            unitPriceMinor: 2000,
            amountMinor: 2000,
            vatRateBp: 2100,
          },
        ])
        expect(q.trace.surcharges).toEqual([
          { priceListId: 'list-leto', surchargeId: 7, matchedMinutes: 60 },
          { priceListId: 'list-leto', surchargeId: 8, matchedMinutes: 60 },
        ])
      },
    )

    it('applies nothing when a resource condition does not match (no floodlights) or before 19:00', async () => {
      const dark = await ask({
        startsAt: '2027-06-07T17:00:00.000Z',
        minutes: 60,
        config: tennis({ ...kurt1, floodlights: false }),
      })
      const early = await ask({ startsAt: '2027-06-07T15:00:00.000Z', minutes: 60, config: tennis(kurt1) })
      expect([dark.quote.lines.map((l) => l.kind), early.quote.lines.map((l) => l.kind)]).toEqual([
        ['court_time'],
        ['court_time'],
      ])
    })
  })

  describe('public-holiday surcharges (T4 review: the G5 "Svátky" chip)', () => {
    type Surcharge = ListJson['surcharges'][number]
    const daySurcharge = (
      id: number,
      weekdays: number[],
      publicHoliday: boolean,
      overrides: Partial<Surcharge> = {},
    ): Surcharge => ({
      id,
      name: publicHoliday ? 'Svátek' : 'Úterý',
      amountMinor: 3000,
      unit: 'per_booking',
      weekdays,
      publicHoliday,
      fromMinute: 0,
      toMinute: H(24),
      appliesIndoor: null,
      appliesFloodlit: null,
      appliesSurface: null,
      ...overrides,
    })
    const surchargesOn = async (startsAt: string, surcharges: Surcharge[]) => {
      const { quote: q } = await ask({ startsAt, minutes: 60, config: config({ priceLists: [list({ surcharges })] }) })
      return q.lines.filter((line) => line.kind === 'surcharge').map((line) => [line.surchargeId, line.amountMinor])
    }
    /** The squash list without its holiday row: a holiday is priced from the rows of its weekday. */
    const noHolidayRows = (surcharges: Surcharge[], rows = list().rows.filter((r) => !r.publicHoliday)) =>
      config({ priceLists: [list({ rows, surcharges })] })

    it('applies a holiday-only surcharge on Út 17. 11. 2026 and not on a normal Tuesday', async () => {
      const holidayOnly = [daySurcharge(9, [], true)]
      expect(await surchargesOn('2026-11-17T08:00:00.000Z', holidayOnly)).toEqual([[9, 3000]])
      expect(await surchargesOn('2026-11-10T08:00:00.000Z', holidayOnly)).toEqual([])
    })

    it('still applies a weekday surcharge on a holiday of a listed weekday, and a flagged one on any weekday', async () => {
      const tuesday = daySurcharge(10, [2], false)
      const saturdayOrHoliday = daySurcharge(11, [6], true)
      expect(await surchargesOn('2026-11-17T08:00:00.000Z', [tuesday, saturdayOrHoliday])).toEqual([
        [10, 3000],
        [11, 3000],
      ])
      expect(await surchargesOn('2026-11-10T08:00:00.000Z', [tuesday, saturdayOrHoliday])).toEqual([[10, 3000]])
    })

    it('applies a holiday-only surcharge on a list with no holiday rows: the slot is priced from the Tuesday row', async () => {
      const { ok, quote: q } = await ask({
        startsAt: '2026-11-17T08:00:00.000Z',
        minutes: 60,
        config: noHolidayRows([daySurcharge(9, [], true)]),
      })
      expect({
        ok,
        lines: q.lines.map((line) => [line.kind, line.priceRowId ?? line.surchargeId, line.amountMinor]),
        total: q.totalMinor,
      }).toEqual({
        ok: true,
        lines: [
          ['court_time', 'row-12345-7', 30000],
          ['surcharge', 9, 3000],
        ],
        total: 33000,
      })
    })

    it('applies no holiday surcharge whose time window excludes the slot', async () => {
      const evening = daySurcharge(12, [], true, { fromMinute: H(18), toMinute: H(22) })
      expect(await surchargesOn('2026-11-17T08:00:00.000Z', [evening])).toEqual([])
      expect(await surchargesOn('2026-11-17T17:00:00.000Z', [evening])).toEqual([[12, 3000]])
    })

    it('applies no holiday surcharge whose indoor or surface condition does not match the indoor wood court', async () => {
      const outdoor = daySurcharge(13, [], true, { appliesIndoor: false })
      const clay = daySurcharge(14, [], true, { appliesSurface: 'clay' })
      const indoorWood = daySurcharge(15, [], true, { appliesIndoor: true, appliesSurface: 'wood' })
      expect(await surchargesOn('2026-11-17T08:00:00.000Z', [outdoor, clay, indoorWood])).toEqual([[15, 3000]])
    })

    it('charges a per-hour holiday surcharge only for the holiday part of Po 16. 11. 23:00 – Út 17. 11. 1:00', async () => {
      const allDay = row(WEEKDAYS, 0, 24, { [DEFAULT]: 30000 })
      const { ok, quote: q } = await ask({
        startsAt: '2026-11-16T22:00:00.000Z',
        minutes: 120,
        config: noHolidayRows([daySurcharge(16, [], true, { unit: 'per_hour', amountMinor: 5000 })], [allDay]),
      })
      expect({
        ok,
        surcharges: q.lines.filter((line) => line.kind === 'surcharge'),
        trace: q.trace.surcharges,
      }).toEqual({
        ok: true,
        surcharges: [
          {
            kind: 'surcharge',
            priceListId: 'list-squash',
            surchargeId: 16,
            name: 'Svátek',
            unit: 'per_hour',
            minutes: 60,
            unitPriceMinor: 5000,
            amountMinor: 5000,
            vatRateBp: 2100,
          },
        ],
        trace: [{ priceListId: 'list-squash', surchargeId: 16, matchedMinutes: 60 }],
      })
    })
  })

  describe('add-ons (§6.2 step 3) and VAT per rate from the summed gross (§2.5)', () => {
    const withAddOns = config({
      addOns: [
        { id: 'a-raketa', name: 'Zapůjčení rakety', unit: 'per_booking', priceMinor: 5000, vatRateBp: null },
        { id: 'a-micky', name: 'Míče', unit: 'per_hour', priceMinor: 3000, vatRateBp: null },
        { id: 'a-napoj', name: 'Nápoj', unit: 'per_booking', priceMinor: 4000, vatRateBp: 1200 },
      ],
    })
    it('prices per booking × quantity and per hour × minutes × quantity; a missing rate takes the list rate', async () => {
      const { quote: q } = await ask({
        startsAt: '2026-11-02T08:00:00.000Z',
        minutes: 90,
        config: withAddOns,
        addOns: [
          { addOnId: 'a-raketa', quantity: 2 },
          { addOnId: 'a-micky', quantity: 1 },
          { addOnId: 'a-napoj', quantity: 3 },
        ],
      })
      expect({ addOns: q.lines.filter((line) => line.kind === 'add_on'), total: q.totalMinor, vat: q.vat }).toEqual({
        addOns: [
          {
            kind: 'add_on',
            addOnId: 'a-raketa',
            name: 'Zapůjčení rakety',
            unit: 'per_booking',
            quantity: 2,
            unitPriceMinor: 5000,
            amountMinor: 10000,
            vatRateBp: 2100,
          },
          {
            kind: 'add_on',
            addOnId: 'a-micky',
            name: 'Míče',
            unit: 'per_hour',
            quantity: 1,
            unitPriceMinor: 3000,
            amountMinor: 4500,
            vatRateBp: 2100,
          },
          {
            kind: 'add_on',
            addOnId: 'a-napoj',
            name: 'Nápoj',
            unit: 'per_booking',
            quantity: 3,
            unitPriceMinor: 4000,
            amountMinor: 12000,
            vatRateBp: 1200,
          },
        ],
        // 450 Kč court time + 100 + 45 at 21 %; 120 at 12 %.
        total: 45000 + 10000 + 4500 + 12000,
        vat: [
          { rateBp: 2100, grossMinor: 59500, vatMinor: 10326 },
          { rateBp: 1200, grossMinor: 12000, vatMinor: 1286 },
        ],
      })
    })
  })

  describe('the fingerprint (§6.4): stable, and sensitive to the price', () => {
    const base = { startsAt: '2026-11-02T08:00:00.000Z', minutes: 60, memberships: CUSTOMER }
    const fingerprint = async (q: Ask) => (await ask(q)).quote.fingerprint

    it('is the same for the same inputs, whenever they are quoted, and for a renamed add-on', async () => {
      const addOn = (name: string) =>
        config({ addOns: [{ id: 'a-raketa', name, unit: 'per_booking', priceMinor: 5000, vatRateBp: null }] })
      const withRaketa = { ...base, addOns: [{ addOnId: 'a-raketa', quantity: 1 }] }
      const prints = [
        await fingerprint(base),
        await fingerprint(base),
        await fingerprint({ ...base, now: '2026-11-01T12:00:00.000Z' }),
      ]
      expect(new Set(prints).size).toBe(1)
      expect(await fingerprint({ ...withRaketa, config: addOn('Raketa') })).toBe(
        await fingerprint({ ...withRaketa, config: addOn('Zapůjčení rakety') }),
      )
    })

    it('changes when the configuration changes the price', async () => {
      const dearer = config({
        priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: 30000, [STUDENTI]: 23000, [CLENOVE]: 24000 })] })],
      })
      expect(await fingerprint({ ...base, config: dearer })).not.toBe(await fingerprint(base))
    })

    it('changes with the group of an equal amount (Studenti 250 vs the default 250)', async () => {
      const cells = (defaultMinor: number) =>
        config({ priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: defaultMinor, [STUDENTI]: 25000 })] })] })
      const studenti = await ask({ ...base, config: cells(30000) })
      const vsichni = await ask({ ...base, config: cells(25000) })
      expect([studenti.quote.appliedGroupIds, vsichni.quote.appliedGroupIds, studenti.quote.totalMinor]).toEqual([
        [STUDENTI],
        [DEFAULT],
        vsichni.quote.totalMinor,
      ])
      expect(studenti.quote.fingerprint).not.toBe(vsichni.quote.fingerprint)
    })

    it('changes with the VAT rate of an equal amount', async () => {
      const at12 = config({ priceLists: [list({ vatRateBp: 1200 })] })
      expect(await fingerprint({ ...base, config: at12 })).not.toBe(await fingerprint(base))
    })

    it('does not depend on the key order of the lines', async () => {
      const { quote: q } = await ask(base)
      const reversed = q.lines.map((line) => Object.fromEntries(Object.entries(line).reverse()))
      const post = async (lines: unknown[]) => {
        const res = await request(app.getHttpServer())
          .post(centreUrl('jih', `${PROBE_PATH}/fingerprint`))
          .send({ lines, totalMinor: q.totalMinor })
          .expect(200)
        return (res.body as { fingerprint: string }).fingerprint
      }
      expect([await post(q.lines), await post(reversed)]).toEqual([q.fingerprint, q.fingerprint])
    })
  })

  describe('discounts (design §6.5, passes design §2.5)', () => {
    /** Thursday 10:00, an hour at the default group's 300. */
    const base = { startsAt: '2026-11-12T09:00:00.000Z', minutes: 60 }
    const rule = (id: string, kind: 'percent' | 'amount', value: number, stackable = false) => ({
      id,
      kind,
      value,
      stackable,
      appliesTo: 'court_time' as const,
      name: null,
    })
    const discountsOf = async (discounts: ReturnType<typeof rule>[], extra: Partial<Ask> = {}) => {
      const { quote: q } = await ask({ ...base, ...extra, config: { ...(extra.config ?? config()), discounts } })
      return {
        total: q.totalMinor,
        lines: q.lines.flatMap((line) => (line.kind === 'discount' ? [[line.discountRuleId, line.amountMinor]] : [])),
      }
    }

    it('rounds a percent half up on the court time alone, and leaves add-ons and surcharges whole', async () => {
      const surcharged = config({
        priceLists: [
          list({
            surcharges: [
              {
                id: 7,
                name: 'Světla',
                amountMinor: 1000,
                unit: 'per_booking',
                weekdays: WEEKDAYS,
                publicHoliday: false,
                fromMinute: 0,
                toMinute: 1440,
                appliesIndoor: null,
                appliesFloodlit: null,
                appliesSurface: null,
              },
            ],
          }),
        ],
      })
      // 30 000 × 0,05 % = 15, whichever the surcharge; 12,5 % of 1 would need the half up: 1 000 × 0,15 % = 1,5.
      expect(await discountsOf([rule('p', 'percent', 5)], { config: surcharged })).toEqual({
        total: 31_000 - 15,
        lines: [['p', -15]],
      })
      const cheap = config({ priceLists: [list({ rows: [row(WEEKDAYS, 7, 15, { [DEFAULT]: 1000 })] })] })
      expect(await discountsOf([rule('p', 'percent', 15)], { config: cheap })).toEqual({
        total: 1000 - 2,
        lines: [['p', -2]],
      })
    })

    it('caps an amount, and a percent above the whole, at the court time', async () => {
      expect(await discountsOf([rule('a', 'amount', 99_999)])).toEqual({ total: 0, lines: [['a', -30_000]] })
      expect(await discountsOf([rule('p', 'percent', 20_000)])).toEqual({ total: 0, lines: [['p', -30_000]] })
    })

    it('sums stackable ones, and takes the larger of that sum and the best single one', async () => {
      const stacks = [rule('s1', 'amount', 1000, true), rule('s2', 'amount', 2000, true)]
      expect(await discountsOf(stacks)).toEqual({
        total: 27_000,
        lines: [
          ['s1', -1000],
          ['s2', -2000],
        ],
      })
      expect(await discountsOf([...stacks, rule('single', 'amount', 2500)])).toEqual({
        total: 27_000,
        lines: [
          ['s1', -1000],
          ['s2', -2000],
        ],
      })
      expect(await discountsOf([...stacks, rule('single', 'amount', 3500)])).toEqual({
        total: 26_500,
        lines: [['single', -3500]],
      })
      expect(await discountsOf([rule('s1', 'amount', 20_000, true), rule('s2', 'amount', 20_000, true)])).toEqual({
        total: 0,
        lines: [
          ['s1', -20_000],
          ['s2', -10_000],
        ],
      })
    })

    it('keeps each VAT rate’s gross at zero or above when the court time spans two rates', async () => {
      const everyHour = (cell: number) => [row(WEEKDAYS, 0, 24, { [DEFAULT]: cell })]
      const midnight = config({
        priceLists: [
          list({ id: 'to-12th', validTo: '2026-11-12', vatRateBp: 2100, rows: everyHour(6000) }),
          list({ id: 'from-13th', validFrom: '2026-11-13', vatRateBp: 1200, rows: everyHour(6000) }),
        ],
        discounts: [rule('p', 'percent', 10_000)],
      })
      const { quote: q } = await ask({ startsAt: '2026-11-12T22:30:00.000Z', minutes: 60, config: midnight })
      expect(q.totalMinor).toBe(0)
      expect(q.vat).toEqual([
        { rateBp: 2100, grossMinor: 0, vatMinor: 0 },
        { rateBp: 1200, grossMinor: 0, vatMinor: 0 },
      ])
    })

    it('a discount changes the fingerprint, what it is called does not', async () => {
      const named = async (name: string | null) => {
        const { quote: q } = await ask({
          ...base,
          config: config({ discounts: [{ ...rule('p', 'percent', 2000), name }] }),
        })
        return q.fingerprint
      }
      const { quote: plain } = await ask(base)
      expect(await named('20 %')).toBe(await named(null))
      expect(await named(null)).not.toBe(plain.fingerprint)
    })

    it('leaves "Běžná cena" at the price without a code', async () => {
      const { quote: q } = await ask({ ...base, config: config({ discounts: [rule('p', 'percent', 2000)] }) })
      expect(q.regularTotalMinor).toBe(30_000)
    })
  })
})
