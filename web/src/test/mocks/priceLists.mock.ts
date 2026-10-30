import { http, HttpResponse } from 'msw'

import { SQUASH } from './catalogue.mock'
import { clenove, studenti, vsichni } from './customerGroups.mock'
import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CreatePriceListDto,
  ErrorCode,
  PriceListDto,
  PricePreviewDto,
  PricePreviewRequestDto,
  PriceRowDto,
  SavePriceListDto,
} from 'src/api/model'

const LISTS_URL = 'http://localhost/api/pricing/price-lists'
const LIST_URL = `${LISTS_URL}/:priceListId`

const listId = (n: number) => `9c1c0000-0000-4000-8000-0000000200${String(n).padStart(2, '0')}`
const H = (hour: number) => hour * 60
const crowns = (amount: number) => amount * 100

const row = (
  n: number,
  weekdays: number[],
  [from, to]: [number, number],
  prices: [string, number][],
  publicHoliday = false,
): PriceRowDto => ({
  id: `row-${String(n)}`,
  weekdays,
  publicHoliday,
  startMinute: H(from),
  endMinute: H(to),
  cells: prices.map(([groupId, amount]) => ({ groupId, amountMinor: crowns(amount) })),
})

// Mirrors screen-admin-price-lists: the published Squash 2026/27 with its four rows and three priced groups.
export const squash2026: PriceListDto = {
  id: listId(1),
  activityId: SQUASH,
  name: 'Squash 2026/27',
  status: 'published',
  supersedesId: null,
  supersededById: null,
  validFrom: '2026-09-01',
  validTo: '2027-08-31',
  unit: 'per_hour',
  vatRateBp: 2100,
  surfaceFilter: null,
  indoorFilter: null,
  rows: [
    row(
      1,
      [1, 2, 3, 4, 5],
      [7, 15],
      [
        [vsichni.id, 300],
        [studenti.id, 220],
        [clenove.id, 240],
      ],
    ),
    row(
      2,
      [1, 2, 3, 4, 5],
      [15, 22],
      [
        [vsichni.id, 400],
        [clenove.id, 320],
      ],
    ),
    row(
      3,
      [6, 7],
      [8, 22],
      [
        [vsichni.id, 360],
        [clenove.id, 300],
      ],
    ),
    row(
      4,
      [],
      [0, 24],
      [
        [vsichni.id, 400],
        [clenove.id, 320],
      ],
      true,
    ),
  ],
  surcharges: [],
}

// G6-draft: a clean draft of the next season.
export const squash2027: PriceListDto = {
  ...squash2026,
  id: listId(2),
  name: 'Squash 2027/28',
  status: 'draft',
  validFrom: '2027-09-01',
  validTo: '2028-08-31',
  rows: squash2026.rows.slice(0, 2),
}

const pricedPreview = (totalMinor: number): PricePreviewDto => ({
  priced: true,
  reason: null,
  totalMinor,
  lines: [
    {
      kind: 'court_time',
      priceListId: '00000000-0000-0000-0000-000000000000',
      priceRowId: null,
      groupId: vsichni.id,
      band: { weekdays: [1, 2, 3, 4, 5], publicHoliday: false, startMinute: H(7), endMinute: H(15) },
      startsAt: '2026-11-02T08:00:00.000Z',
      endsAt: '2026-11-02T09:00:00.000Z',
      minutes: 60,
      unit: 'per_hour',
      unitPriceMinor: totalMinor,
      amountMinor: totalMinor,
      vatRateBp: 2100,
    },
  ],
  vat: [{ rateBp: 2100, grossMinor: totalMinor, vatMinor: Math.round((totalMinor * 2100) / 12100) }],
})

type Call = { method: string; path: string; body: unknown }
type Failure = { status: number; code: ErrorCode; details?: string[] }

// The api's price lists as one mutable list; every call is kept and the next write can be made to fail. The preview
// answers the default group's price unless a test sets its own answer.
export const priceListsStore = (seed: PriceListDto[] = [squash2026]) => {
  const lists = seed.map((list) => structuredClone(list))
  const calls: Call[] = []
  const state: { failNext?: Failure; preview: (request: PricePreviewRequestDto) => PricePreviewDto } = {
    preview: (request) => {
      const cell = request.list.rows[0]?.cells.find((entry) => entry.groupId === request.groupId)
      return pricedPreview(cell?.amountMinor ?? request.list.rows[0]?.cells[0]?.amountMinor ?? 0)
    },
  }
  let created = 10

  const guarded =
    (answer: (id: string, body: unknown, url: URL) => object | undefined | null, status = 200) =>
    async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
      if (!isAuthorized(request)) return unauthorized()
      const url = new URL(request.url)
      const body: unknown = request.method === 'GET' ? null : await request.json().catch(() => null)
      calls.push({ method: request.method, path: url.pathname, body })
      const read = request.method === 'GET' || url.pathname.endsWith('/preview')
      const pending = read ? undefined : state.failNext
      if (pending) {
        state.failNext = undefined
        return failure(pending.status, pending.code, pending.details)
      }
      const result = answer(typeof params.priceListId === 'string' ? params.priceListId : '', body, url)
      if (result === null) return new HttpResponse(null, { status: 204 })
      return result ? HttpResponse.json(result, { status }) : failure(404, 'NOT_FOUND')
    }
  const find = (id: string) => lists.find((list) => list.id === id)
  const withRows = (base: PriceListDto, body: SavePriceListDto): PriceListDto => ({
    ...base,
    ...body,
    rows: body.rows.map((entry, index) => ({ ...entry, id: `${base.id}-row-${String(index)}` })),
    surcharges: body.surcharges.map((entry, index) => ({ ...entry, id: index + 1 })),
  })

  const handlers = [
    http.post(
      `${LISTS_URL}/preview`,
      guarded((_, body) => state.preview(body as PricePreviewRequestDto)),
    ),
    http.get(
      LISTS_URL,
      guarded((_, __, url) => {
        const activityId = url.searchParams.get('activityId')
        const data = lists
          .filter((list) => list.activityId === activityId)
          .map(({ rows: _rows, surcharges: _surcharges, ...summary }) => summary)
        return { data, pageSize: 200, pageNumber: 0, pageCount: 1, total: data.length }
      }),
    ),
    http.get(
      LIST_URL,
      guarded((id) => find(id)),
    ),
    http.post(
      LISTS_URL,
      guarded((_, body) => {
        const { activityId, supersedesId, ...rest } = body as CreatePriceListDto
        created += 1
        const base = { ...squash2026, id: listId(created), activityId, supersedesId, status: 'draft' as const }
        const list = withRows(base, rest)
        lists.push(list)
        return list
      }, 201),
    ),
    http.put(
      LIST_URL,
      guarded((id, body) => {
        const list = find(id)
        if (!list) return undefined
        Object.assign(list, withRows(list, body as SavePriceListDto))
        return list
      }),
    ),
    http.post(
      `${LIST_URL}/publish`,
      guarded((id) => {
        const list = find(id)
        if (list) list.status = 'published'
        return list
      }),
    ),
    http.post(
      `${LIST_URL}/archive`,
      guarded((id) => {
        const list = find(id)
        if (list) list.status = 'archived'
        return list
      }),
    ),
    http.delete(
      LIST_URL,
      guarded((id) => {
        const index = lists.findIndex((list) => list.id === id)
        if (index === -1) return undefined
        lists.splice(index, 1)
        return null
      }),
    ),
  ]

  const sent = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.path === path).map((call) => call.body)
  return { lists, handlers, calls, sent, state }
}
