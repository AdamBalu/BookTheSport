import { type APIRequestContext, expect, test } from '@playwright/test'

import { addDays, centreClient, centreToday, expectApiError, QE_PREFIX, SEED } from '../support/catalogue.ts'
import { psql } from '../support/db.ts'
import {
  deskQuote,
  expectQuote,
  GROUPS_PATH,
  H,
  holidayFrom,
  listGroups,
  ordinaryDayFrom,
  PRICING,
  type Quote,
  quoteRequest,
  validity,
} from '../support/pricing.ts'

// The pricing api behind the customer-groups screen and future booking (docs/superpowers/plans/2026-10-30-pricing.md
// T3–T5 and the holiday surcharges of d509b30; design §4–§6, §9.1) on the real stack with real tokens: server quotes
// for the desk and for a signed-in customer over the seeded grid (PRC-1–PRC-6, PRC-8, PRC-10, XC-8), the price-list
// lifecycle with supersession (PRC-1, XC-26), the admin preview of an unsaved list (PRC-9), and who may do what (§2.2,
// XC-3). Price lists are written on Badminton only, which has no seeded list (design §8, §12): the spec archives every
// "QE " list it published and deletes its drafts, so a seed rerun never meets the overlap constraint. PRC-7's booking
// snapshot is customer-booking's (design §1.1); here only its half: a published list is immutable and a successor
// prices only dates from its effective date.

const ADMIN = 'test-centre-admin'
const RECEPTION = 'test-reception'
const CUSTOMER = 'test-customer'
const LISTS_PATH = '/pricing/price-lists'

type PriceListBody = {
  name: string
  validFrom: string
  validTo: string | null
  unit: 'per_hour' | 'per_slot'
  vatRateBp: number
  surfaceFilter: null
  indoorFilter: null
  rows: {
    weekdays: number[]
    publicHoliday: boolean
    startMinute: number
    endMinute: number
    cells: { groupId: string; amountMinor: number }[]
  }[]
  surcharges: {
    name: string
    amountMinor: number
    unit: 'per_hour' | 'per_booking'
    weekdays: number[]
    publicHoliday: boolean
    fromMinute: number
    toMinute: number
    appliesIndoor: null
    appliesFloodlit: null
    appliesSurface: null
  }[]
}
type PriceList = {
  id: string
  name: string
  status: 'draft' | 'published' | 'archived'
  validFrom: string
  validTo: string | null
  supersedesId: string | null
  supersededById: string | null
}

const defaultGroupId = async (request: APIRequestContext) => {
  const groups = await listGroups(await centreClient(request, RECEPTION))
  const group = groups.find((g) => g.isDefault)
  expect(group?.name).toBe('Všichni')
  return group?.id ?? ''
}

// Badminton every day 7–22 at `price` (Studenti 250), plus a public-holiday-only surcharge of 20 per booking.
const badmintonList = (name: string, validFrom: string, price: number, defaultGroup: string): PriceListBody => ({
  name: `${QE_PREFIX}${name}`,
  validFrom,
  validTo: null,
  unit: 'per_hour',
  vatRateBp: 2100,
  surfaceFilter: null,
  indoorFilter: null,
  rows: [
    {
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      publicHoliday: false,
      startMinute: H(7),
      endMinute: H(22),
      cells: [
        { groupId: defaultGroup, amountMinor: price },
        { groupId: PRICING.studenti, amountMinor: 25000 },
      ],
    },
  ],
  surcharges: [
    {
      name: 'Svátek',
      amountMinor: 2000,
      unit: 'per_booking',
      weekdays: [],
      publicHoliday: true,
      fromMinute: 0,
      toMinute: H(24),
      appliesIndoor: null,
      appliesFloodlit: null,
      appliesSurface: null,
    },
  ],
})

// The same list with no default-group cell (the first cell of each row).
const withoutDefaultCell = (list: PriceListBody): PriceListBody => ({
  ...list,
  rows: list.rows.map((row) => ({ ...row, cells: row.cells.slice(1) })),
})

// Archives every published QE list and deletes every QE draft on Badminton (drafts first: an open superseding draft
// blocks its predecessor's archive).
const sweepLists = async (request: APIRequestContext) => {
  const api = await centreClient(request, ADMIN)
  const lists = await api.json<{ data: PriceList[] }>(
    'GET',
    `${LISTS_PATH}?activityId=${SEED.badminton}&includeArchived=true&pageSize=200`,
    200,
  )
  const ours = lists.data.filter((list) => list.name.startsWith(QE_PREFIX))
  for (const list of ours.filter((l) => l.status === 'draft'))
    expect((await api.send('DELETE', `${LISTS_PATH}/${list.id}`)).status()).toBe(204)
  for (const list of ours.filter((l) => l.status === 'published'))
    await api.json('POST', `${LISTS_PATH}/${list.id}/archive`, 200)
}

const badminton = (date: string, minute = H(9)) => ({
  activityId: SEED.badminton,
  resourceId: SEED.badmintonKurt1,
  date,
  minute,
})

test.describe('Quotes over the seeded price lists', () => {
  test('price a squash slot per band and by the lowest group on the date of play (PRC-2, PRC-4, PRC-5, PRC-10)', async ({
    request,
  }) => {
    const desk = await centreClient(request, RECEPTION)
    const squash = (date: string, minute: number) => ({
      activityId: SEED.squash,
      resourceId: SEED.squashKurt1,
      date,
      minute,
    })
    // Po 9:00: test-customer is a student (220) and a member (240) → the lowest, Studenti; the desk sees the regular 300.
    const morning = await deskQuote(desk, squash('2026-11-02', H(9)), PRICING.jihCustomer)
    expectQuote(morning, 22000, ['Studenti'], [22000])
    expect(morning.regularTotalMinor).toBe(30000)
    // Po 18:00: Studenti has no cell in 15–22 (= the default 400), Členové 320.
    expectQuote(await deskQuote(desk, squash('2026-11-02', H(18)), PRICING.jihCustomer), 32000, ['Členové'], [32000])
    // A walk-in across two bands, 14:30–15:30: priced per slot, 150 + 200, VAT from the total (PRC-5, PRC-8).
    const across = await deskQuote(desk, squash('2026-11-02', H(14) + 30))
    expectQuote(across, 35000, ['Všichni'], [15000, 20000])
    expect(across.vat).toEqual([{ rateBp: 2100, grossMinor: 35000, vatMinor: 6074 }])
    expect(across.currency).toBe('CZK')
    // The public holiday 17. 11. takes the holiday row (400).
    expectQuote(await deskQuote(desk, squash('2026-11-17', H(9))), 40000, ['Všichni'], [40000])
    // Eva is a student until 31. 12. 2026: the date of play decides, not the date of quoting.
    expectQuote(await deskQuote(desk, squash('2026-12-28', H(9)), PRICING.eva), 22000, ['Studenti'], [22000])
    expectQuote(await deskQuote(desk, squash('2027-01-04', H(9)), PRICING.eva), 30000, ['Všichni'], [30000])
    expectQuote(await deskQuote(desk, squash('2027-01-01', H(9)), PRICING.eva), 40000, ['Všichni'], [40000])
  })

  test('price a court by the booked activity, the list filters and surcharges (PRC-1, PRC-6)', async ({ request }) => {
    const desk = await centreClient(request, RECEPTION)
    const court = (activityId: string, resourceId: string, date: string, minute: number, minutes = 60) => ({
      activityId,
      resourceId,
      date,
      minute,
      minutes,
    })
    // Hřiště serves Tenis (its concrete list, 250) and Nohejbal (200).
    expectQuote(await deskQuote(desk, court(SEED.tenis, SEED.hriste, '2026-11-03', H(10))), 25000, ['Všichni'], [25000])
    expectQuote(
      await deskQuote(desk, court(SEED.nohejbal, SEED.hriste, '2026-11-03', H(10))),
      20000,
      ['Všichni'],
      [20000],
    )
    // Indoor winter list, three bands: 20:00–22:00 → 550 + 450 (PRC-10).
    expectQuote(
      await deskQuote(desk, court(SEED.tenis, SEED.tenisKurt3, '2026-11-03', H(20), 120)),
      100000,
      ['Všichni'],
      [55000, 45000],
    )
    // Outdoor clay summer list: the floodlight surcharge from 19:00 only.
    const lit = await deskQuote(desk, court(SEED.tenis, SEED.tenisKurt1, '2027-06-07', H(19)))
    expect(lit.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['court_time', 36000],
      ['surcharge', 5000],
    ])
    expectQuote(
      await deskQuote(desk, court(SEED.tenis, SEED.tenisKurt1, '2027-06-07', H(18))),
      36000,
      ['Všichni'],
      [36000],
    )
    // No list covers an outdoor clay court in November: unpriced, never a made-up price.
    const unpriced = await desk.send('POST', '/pricing/desk-quotes', {
      ...quoteRequest(court(SEED.tenis, SEED.tenisKurt1, '2026-11-03', H(10))),
      customerProfileId: null,
    })
    await expectApiError(unpriced, 409, 'PRICE_UNAVAILABLE')
    // Add-ons are lines of their own (Zapůjčení rakety 50 × 2).
    const withRacket = await desk.json<Quote>('POST', '/pricing/desk-quotes', 200, {
      ...quoteRequest({ activityId: SEED.squash, resourceId: SEED.squashKurt1, date: '2026-11-02', minute: H(9) }),
      addOns: [{ addOnId: SEED.squashRacket, quantity: 2 }],
      customerProfileId: null,
    })
    expect(withRacket.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['court_time', 30000],
      ['add_on', 10000],
    ])
  })

  test("a customer's quote prices only their own profile and never takes a client price (XC-8)", async ({
    request,
  }) => {
    const customer = await centreClient(request, CUSTOMER, 'jih', { staff: false })
    const slot = quoteRequest({
      activityId: SEED.squash,
      resourceId: SEED.squashKurt1,
      date: '2026-11-02',
      minute: H(9),
    })
    const own = await customer.json<Quote>('POST', '/pricing/quotes', 200, slot)
    expectQuote(own, 22000, ['Studenti'], [22000])
    await expectApiError(
      await customer.send('POST', '/pricing/quotes', { ...slot, customerProfileId: PRICING.eva }),
      400,
      'VALIDATION_FAILED',
    )
    await expectApiError(
      await customer.send('POST', '/pricing/quotes', { ...slot, totalMinor: 1 }),
      400,
      'VALIDATION_FAILED',
    )
    // The desk route does not exist for a customer (ADR-0016), and a guest has no quote.
    expect((await customer.send('POST', '/pricing/desk-quotes', { ...slot, customerProfileId: null })).status()).toBe(
      404,
    )
    expect((await (await centreClient(request, null)).send('POST', '/pricing/quotes', slot)).status()).toBe(401)
    await expectApiError(
      await customer.send('POST', '/pricing/quotes', { ...slot, minutes: 45 }),
      400,
      'INVALID_BOOKING_LENGTHS',
    )
    await expectApiError(
      await customer.send('POST', '/pricing/quotes', { ...slot, resourceId: SEED.tenisKurt1 }),
      400,
      'RESOURCE_NOT_FOR_ACTIVITY',
    )

    // sever prices in EUR with its own VAT rate (PRC-8).
    const sever = await centreClient(request, CUSTOMER, 'sever', { staff: false })
    const euro = await sever.json<Quote>(
      'POST',
      '/pricing/quotes',
      200,
      quoteRequest({ activityId: SEED.severTennis, resourceId: SEED.severCourt1, date: '2026-11-02', minute: H(9) }),
    )
    expect(euro.currency).toBe('EUR')
    expect(euro.totalMinor).toBe(2400)
    expect(euro.vat).toEqual([{ rateBp: 2300, grossMinor: 2400, vatMinor: 449 }])
  })
})

test.describe('Who may read and change pricing (§2.2, XC-3)', () => {
  test('reception reads and quotes; only the centre admin changes; foreign ids are 404', async ({ request }) => {
    const reception = await centreClient(request, RECEPTION)
    const admin = await centreClient(request, ADMIN)
    const groups = await listGroups(reception)
    expect(groups.find((g) => g.isDefault)?.name).toBe('Všichni')
    expect((await reception.send('GET', `${LISTS_PATH}/${PRICING.squashList}`)).status()).toBe(200)

    const group = { name: `${QE_PREFIX}forbidden`, joinRule: 'manual', validity: validity('permanent') }
    await expectApiError(await reception.send('POST', GROUPS_PATH, group), 403, 'FORBIDDEN')
    await expectApiError(
      await reception.send('PATCH', `${GROUPS_PATH}/${PRICING.clenove}`, { name: 'X' }),
      403,
      'FORBIDDEN',
    )
    await expectApiError(await reception.send('POST', `${GROUPS_PATH}/${PRICING.clenove}/archive`), 403, 'FORBIDDEN')
    await expectApiError(
      await reception.send('GET', `${GROUPS_PATH}/${PRICING.studenti}/impact?kind=permanent`),
      403,
      'FORBIDDEN',
    )
    const defaultGroup = await defaultGroupId(request)
    const draft = badmintonList('forbidden', centreToday(), 30000, defaultGroup)
    await expectApiError(
      await reception.send('POST', LISTS_PATH, { activityId: SEED.badminton, supersedesId: null, ...draft }),
      403,
      'FORBIDDEN',
    )
    await expectApiError(
      await reception.send('POST', `${LISTS_PATH}/preview`, {
        activityId: SEED.badminton,
        list: draft,
        resourceId: SEED.badmintonKurt1,
        date: '2026-11-03',
        startMinute: H(9),
        minutes: 60,
        groupId: defaultGroup,
      }),
      403,
      'FORBIDDEN',
    )
    expect((await (await centreClient(request, null)).send('GET', GROUPS_PATH)).status()).toBe(401)

    // The default group is locked; a client cannot set server-owned fields.
    await expectApiError(
      await admin.send('PATCH', `${GROUPS_PATH}/${defaultGroup}`, { name: 'X' }),
      409,
      'DEFAULT_GROUP_LOCKED',
    )
    await expectApiError(
      await admin.send('POST', `${GROUPS_PATH}/${defaultGroup}/archive`),
      409,
      'DEFAULT_GROUP_LOCKED',
    )
    await expectApiError(await admin.send('POST', GROUPS_PATH, { ...group, isDefault: true }), 400, 'VALIDATION_FAILED')
    await expectApiError(
      await admin.send('POST', GROUPS_PATH, { ...group, joinRule: 'automatic' }),
      400,
      'VALIDATION_FAILED',
    )
    await expectApiError(
      await admin.send('POST', GROUPS_PATH, { ...group, validity: validity('document') }),
      400,
      'INVALID_GROUP_VALIDITY',
    )
    await expectApiError(
      await admin.send('POST', GROUPS_PATH, { ...group, validity: validity('months', { months: 61 }) }),
      400,
      'INVALID_GROUP_VALIDITY',
    )
    await expectApiError(
      await admin.send('POST', GROUPS_PATH, {
        ...group,
        validity: validity('until_date', { untilDate: addDays(centreToday(), -1) }),
      }),
      400,
      'INVALID_GROUP_VALIDITY',
    )
    await expectApiError(await admin.send('POST', GROUPS_PATH, { ...group, name: 'studenti' }), 409, 'GROUP_NAME_TAKEN')

    // sever's rows answer 404 on jih, the same as rows that do not exist.
    const severGroup = psql(
      `SELECT g.id FROM pricing_customer_group g JOIN centre c ON c.id = g.centre_id WHERE c.slug = 'sever' AND g.join_rule = 'automatic'`,
    )
    expect(severGroup).toMatch(/^[0-9a-f-]{36}$/)
    await expectApiError(await admin.send('GET', `${GROUPS_PATH}/${severGroup}`), 404, 'NOT_FOUND')
    await expectApiError(await admin.send('GET', `${LISTS_PATH}/${PRICING.severTennisList}`), 404, 'NOT_FOUND')
    await expectApiError(
      await reception.send('POST', '/pricing/desk-quotes', {
        ...quoteRequest({
          activityId: SEED.severTennis,
          resourceId: SEED.severCourt1,
          date: '2026-11-02',
          minute: H(9),
        }),
        customerProfileId: null,
      }),
      404,
      'NOT_FOUND',
    )
  })
})

test.describe('Price lists on Badminton as the centre admin', () => {
  test.beforeAll(async ({ request }) => {
    await sweepLists(request)
  })
  test.afterEach(async ({ request }) => {
    await sweepLists(request)
  })

  test('previews an unsaved list per group, on a holiday and outside its bands (PRC-9, PRC-6)', async ({ request }) => {
    const admin = await centreClient(request, ADMIN)
    const defaultGroup = await defaultGroupId(request)
    const today = centreToday()
    const list = badmintonList('preview', today, 30000, defaultGroup)
    const preview = async (date: string, startMinute: number, groupId: string, body = list) =>
      admin.json<{
        priced: boolean
        reason: string | null
        totalMinor: number | null
        lines: { kind: string; amountMinor: number }[]
      }>('POST', `${LISTS_PATH}/preview`, 200, {
        activityId: SEED.badminton,
        list: body,
        resourceId: SEED.badmintonKurt1,
        date,
        startMinute,
        minutes: 60,
        groupId,
      })
    const ordinary = ordinaryDayFrom(addDays(today, 1))
    expect(await preview(ordinary, H(9), defaultGroup)).toMatchObject({ priced: true, reason: null, totalMinor: 30000 })
    expect(await preview(ordinary, H(9), PRICING.studenti)).toMatchObject({ priced: true, totalMinor: 25000 })
    // An empty cell is the default group's price.
    expect(await preview(ordinary, H(9), PRICING.clenove)).toMatchObject({ priced: true, totalMinor: 30000 })
    // On a public holiday the holiday-only surcharge applies (d509b30).
    const holiday = await preview(holidayFrom(today), H(9), defaultGroup)
    expect(holiday.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['court_time', 30000],
      ['surcharge', 2000],
    ])
    expect(await preview(ordinary, H(6), defaultGroup)).toMatchObject({
      priced: false,
      reason: 'no_price_row',
      totalMinor: null,
    })
    const noDefault = withoutDefaultCell(list)
    expect(await preview(ordinary, H(9), defaultGroup, noDefault)).toMatchObject({ priced: false, reason: 'no_price' })
    // A preview writes nothing: Badminton still has no price.
    await expectApiError(
      await admin.send('POST', '/pricing/desk-quotes', {
        ...quoteRequest(badminton(ordinary)),
        customerProfileId: null,
      }),
      409,
      'PRICE_UNAVAILABLE',
    )
  })

  test('publishes, freezes and supersedes a list from an effective date (PRC-1, XC-26)', async ({ request }) => {
    const admin = await centreClient(request, ADMIN)
    const desk = await centreClient(request, RECEPTION)
    const defaultGroup = await defaultGroupId(request)
    const today = centreToday()
    const tomorrow = addDays(today, 1)
    const later = ordinaryDayFrom(addDays(today, 2))

    // Completeness and VAT are checked before anything is published.
    const incomplete = withoutDefaultCell(badmintonList('incomplete', today, 30000, defaultGroup))
    const draftId = (
      await admin.json<PriceList>('POST', LISTS_PATH, 201, {
        activityId: SEED.badminton,
        supersedesId: null,
        ...incomplete,
      })
    ).id
    await expectApiError(await admin.send('POST', `${LISTS_PATH}/${draftId}/publish`), 400, 'PRICE_LIST_INCOMPLETE')
    expect((await admin.send('DELETE', `${LISTS_PATH}/${draftId}`)).status()).toBe(204)
    await expectApiError(
      await admin.send('POST', LISTS_PATH, {
        activityId: SEED.badminton,
        supersedesId: null,
        ...badmintonList('vat', today, 30000, defaultGroup),
        vatRateBp: 2300,
      }),
      400,
      'INVALID_VAT_RATE',
    )

    // First list: today → open, 300.
    const first = badmintonList('A', today, 30000, defaultGroup)
    const a = await admin.json<PriceList>('POST', LISTS_PATH, 201, {
      activityId: SEED.badminton,
      supersedesId: null,
      ...first,
    })
    expect(a.status).toBe('draft')
    expect((await admin.json<PriceList>('POST', `${LISTS_PATH}/${a.id}/publish`, 200)).status).toBe('published')
    expectQuote(await deskQuote(desk, badminton(later)), 30000, ['Všichni'], [30000])
    expectQuote(await deskQuote(desk, badminton(later), PRICING.jihCustomer), 25000, ['Studenti'], [25000])
    const holiday = await deskQuote(desk, badminton(holidayFrom(today)))
    expect(holiday.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
      ['court_time', 30000],
      ['surcharge', 2000],
    ])

    // Published = immutable; a second list over the same dates cannot be published.
    await expectApiError(await admin.send('PUT', `${LISTS_PATH}/${a.id}`, first), 409, 'PRICE_LIST_PUBLISHED')
    await expectApiError(await admin.send('DELETE', `${LISTS_PATH}/${a.id}`), 409, 'PRICE_LIST_PUBLISHED')
    const twin = await admin.json<PriceList>('POST', LISTS_PATH, 201, {
      activityId: SEED.badminton,
      supersedesId: null,
      ...badmintonList('twin', today, 31000, defaultGroup),
    })
    await expectApiError(await admin.send('POST', `${LISTS_PATH}/${twin.id}/publish`), 409, 'PRICE_LIST_OVERLAP')
    expect((await admin.send('DELETE', `${LISTS_PATH}/${twin.id}`)).status()).toBe(204)

    // An edit is a superseding draft: one at a time, never starting in the past.
    const second = badmintonList('B', addDays(today, -1), 35000, defaultGroup)
    const b = await admin.json<PriceList>('POST', LISTS_PATH, 201, {
      activityId: SEED.badminton,
      supersedesId: a.id,
      ...second,
    })
    await expectApiError(
      await admin.send('POST', LISTS_PATH, { activityId: SEED.badminton, supersedesId: a.id, ...second }),
      409,
      'PRICE_LIST_DRAFT_EXISTS',
    )
    await expectApiError(await admin.send('POST', `${LISTS_PATH}/${a.id}/archive`), 409, 'PRICE_LIST_DRAFT_EXISTS')
    await expectApiError(await admin.send('POST', `${LISTS_PATH}/${b.id}/publish`), 409, 'PRICE_LIST_PAST')
    await admin.json('PUT', `${LISTS_PATH}/${b.id}`, 200, { ...second, validFrom: tomorrow })
    expect(await admin.json<PriceList>('POST', `${LISTS_PATH}/${b.id}/publish`, 200)).toMatchObject({
      status: 'published',
      validFrom: tomorrow,
      supersedesId: a.id,
    })
    expect(await admin.json<PriceList>('GET', `${LISTS_PATH}/${a.id}`, 200)).toMatchObject({
      status: 'published',
      validTo: today,
      supersededById: b.id,
    })
    // Today keeps the old price; from tomorrow the new one applies (nothing changes retroactively).
    expectQuote(await deskQuote(desk, badminton(today, H(21))), 30000, ['Všichni'], [30000])
    expectQuote(await deskQuote(desk, badminton(later)), 35000, ['Všichni'], [35000])
    await expectApiError(
      await admin.send('POST', LISTS_PATH, { activityId: SEED.badminton, supersedesId: a.id, ...second }),
      409,
      'PRICE_LIST_SUPERSEDED',
    )

    // XC-26 audit: the supersession wrote one entry on each list, by a staff member.
    const audit = psql(
      `SELECT entity_id || ' ' || actor_kind || ' ' || new_values::text FROM audit_log_entry WHERE entity_type = 'PriceList' AND entity_id IN ('${a.id}', '${b.id}') ORDER BY id`,
    ).split('\n')
    expect(audit).toEqual([
      expect.stringMatching(new RegExp(`^${a.id} staff .*"name": "QE A"`)),
      `${a.id} staff {"status": "published"}`,
      expect.stringMatching(new RegExp(`^${b.id} staff .*"name": "QE B"`)),
      `${b.id} staff {"validFrom": "${tomorrow}"}`,
      `${b.id} staff {"status": "published"}`,
      `${a.id} staff {"validTo": "${today}"}`,
    ])

    // Archived lists price nothing.
    for (const id of [b.id, a.id]) await admin.json('POST', `${LISTS_PATH}/${id}/archive`, 200)
    await expectApiError(
      await desk.send('POST', '/pricing/desk-quotes', { ...quoteRequest(badminton(later)), customerProfileId: null }),
      409,
      'PRICE_UNAVAILABLE',
    )
  })
})
