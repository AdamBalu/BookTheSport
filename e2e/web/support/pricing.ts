import { type APIRequestContext, type APIResponse, expect } from '@playwright/test'

import { addDays, type CentreClient, centreClient, centreInstant, QE_PREFIX, SEED } from './catalogue.ts'

// Pricing (docs/superpowers/specs/2026-10-30-pricing-design.md) on the real stack. Seed: api `npm run seed`
// (design §8; ids from api/prisma/seed/pricing.seed.ts PRICING_IDS and api/prisma/seed/people.ids.ts PEOPLE_IDS).

const pricingId = (kind: number, n: number) =>
  `9c1c0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

export const PRICING = {
  studenti: pricingId(1, 1),
  clenove: pricingId(1, 2),
  squashList: pricingId(2, 1),
  severTennisList: pricingId(2, 101),
  // test-customer's jih profile: Studenti 2026-09-01 → 2027-06-30, Členové 2026-01-01 → permanent.
  jihCustomer: 'c2000000-0000-4000-8000-000000000101',
  // The desk profile Eva Svobodová: Studenti 2026-09-01 → 2026-12-31.
  eva: 'c2000000-0000-4000-8000-000000000203',
} as const

// jih's seeded public holidays (api/prisma/seed/catalogue.seed.ts `holidays`), single days of each range.
const SEED_HOLIDAYS = new Set([
  '2026-11-17',
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2027-01-01',
  '2027-03-26',
  '2027-03-29',
  '2027-05-01',
  '2027-05-08',
  '2027-07-05',
  '2027-07-06',
  '2027-09-28',
  '2027-10-28',
  '2027-11-17',
  '2027-12-24',
  '2027-12-25',
  '2027-12-26',
])

// The first seeded holiday on or after `from`, and the first ordinary day on or after `from`.
export const holidayFrom = (from: string) => [...SEED_HOLIDAYS].sort().find((day) => day >= from) ?? ''
export const ordinaryDayFrom = (from: string) => {
  let day = from
  while (SEED_HOLIDAYS.has(day)) day = addDays(day, 1)
  return day
}

export type GroupValidity = {
  kind: 'permanent' | 'until_date' | 'yearly' | 'months' | 'document'
  untilDate: string | null
  untilMmdd: number | null
  months: number | null
}
export type CustomerGroup = {
  id: string
  name: string
  isDefault: boolean
  joinRule: 'automatic' | 'manual' | 'desk_verified'
  validity: GroupValidity
  memberCount: number
  archivedAt: string | null
}
export type GroupImpact = {
  memberCount: number
  endEarlierCount: number
  endedCount: number
  uniformValidUntil: string | null
  recomputable: boolean
}

export const validity = (kind: GroupValidity['kind'], params: Partial<GroupValidity> = {}): GroupValidity => ({
  kind,
  untilDate: null,
  untilMmdd: null,
  months: null,
  ...params,
})

export const GROUPS_PATH = '/pricing/customer-groups'

export const listGroups = async (api: CentreClient) =>
  (await api.json<{ data: CustomerGroup[] }>('GET', `${GROUPS_PATH}?pageSize=200&includeArchived=true`, 200)).data

// The default group ("Všichni"), read as reception.
export const defaultGroupId = async (request: APIRequestContext) => {
  const groups = await listGroups(await centreClient(request, 'test-reception'))
  const group = groups.find((g) => g.isDefault)
  expect(group?.name).toBe('Všichni')
  return group?.id ?? ''
}

export const LISTS_PATH = '/pricing/price-lists'

// A price read's answer for a time without a price: a 200 with its reason, never an error.
export const expectUnpriced = async (response: APIResponse, reason: string) => {
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  expect(JSON.parse(text)).toMatchObject({ priced: false, reason })
}

export type PriceList = {
  id: string
  name: string
  status: 'draft' | 'published' | 'archived'
  validFrom: string
  validTo: string | null
  supersedesId: string | null
  supersededById: string | null
}

// Price lists are written on Beach volejbal only, which has no seeded list (benefit cards priced Badminton and Padel). Archives every published QE
// list and deletes every QE draft there (drafts first: an open superseding draft blocks its predecessor's archive), so
// a seed rerun never meets the overlap constraint.
export const sweepQeLists = async (request: APIRequestContext) => {
  const api = await centreClient(request, 'test-centre-admin')
  const lists = await api.json<{ data: PriceList[] }>(
    'GET',
    `${LISTS_PATH}?activityId=${SEED.beach}&includeArchived=true&pageSize=200`,
    200,
  )
  const ours = lists.data.filter((list) => list.name.startsWith(QE_PREFIX))
  for (const list of ours.filter((l) => l.status === 'draft'))
    expect((await api.send('DELETE', `${LISTS_PATH}/${list.id}`)).status()).toBe(204)
  for (const list of ours.filter((l) => l.status === 'published'))
    await api.json('POST', `${LISTS_PATH}/${list.id}/archive`, 200)
}

type QuoteLine = { kind: 'court_time' | 'surcharge' | 'add_on'; name?: string; amountMinor: number }
export type Quote = {
  currency: string
  totalMinor: number
  regularTotalMinor: number
  appliedGroups: { groupId: string; name: string }[]
  lines: QuoteLine[]
  vat: { rateBp: number; grossMinor: number; vatMinor: number }[]
}

type Slot = { activityId: string; resourceId: string; date: string; minute: number; minutes?: number }

export const quoteRequest = ({ activityId, resourceId, date, minute, minutes = 60 }: Slot) => ({
  activityId,
  resourceId,
  startsAt: centreInstant(date, minute),
  minutes,
  addOns: [] as { addOnId: string; quantity: number }[],
})

// A reception quote (`customerProfileId` null = a walk-in, who pays the default group's price).
export const deskQuote = (api: CentreClient, slot: Slot, customerProfileId: string | null = null) =>
  api.json<Quote>('POST', '/pricing/desk-quotes', 200, { ...quoteRequest(slot), customerProfileId })

// total, the names of the groups that set it, and the amount of each line in order.
export const expectQuote = (quote: Quote, totalMinor: number, groups: readonly string[], lines: readonly number[]) => {
  expect(quote.totalMinor).toBe(totalMinor)
  expect(quote.appliedGroups.map((group) => group.name)).toEqual(groups)
  expect(quote.lines.map((line) => line.amountMinor)).toEqual(lines)
}

export const H = (hour: number) => hour * 60
