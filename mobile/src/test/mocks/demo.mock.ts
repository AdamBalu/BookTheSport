import { http, HttpResponse } from 'msw'

import { TEST_API_URL } from '../fakes'

import type { DemoItemDto, GetManyAndCount } from 'src/api/model'

const DEMO_ITEMS_URL = `${TEST_API_URL}/demo/items`

const itemsData: DemoItemDto[] = [
  { id: 1, name: 'Tennis court A', createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z' },
  { id: 2, name: 'Squash court 3', createdAt: '2026-09-02T08:00:00.000Z', updatedAt: '2026-09-02T08:00:00.000Z' },
]

const paginated = (data: DemoItemDto[], pageSize = 50, pageNumber = 0): GetManyAndCount => ({
  data,
  pageSize,
  pageNumber,
  pageCount: Math.ceil(data.length / pageSize),
  total: data.length,
})

const isAuthorized = (request: Request) => request.headers.get('Authorization')?.startsWith('Bearer ') === true

export const demoHandlers = [
  http.get(DEMO_ITEMS_URL, ({ request }) => {
    if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
    return HttpResponse.json(paginated(itemsData))
  }),
]

/** POST succeeds and hands the request body to `onBody`. */
export const createItemHandler = (onBody: (body: unknown) => void) =>
  http.post(DEMO_ITEMS_URL, async ({ request }) => {
    if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
    const body: unknown = await request.json()
    onBody(body)
    return HttpResponse.json<DemoItemDto>(
      { id: 3, name: 'Padel court 1', createdAt: '2026-09-03T08:00:00.000Z', updatedAt: '2026-09-03T08:00:00.000Z' },
      { status: 201 },
    )
  })

/** POST answers with `status` (5xx: transient, 4xx: business rejection). */
export const createItemFailsHandler = (status = 500) =>
  http.post(DEMO_ITEMS_URL, () => new HttpResponse(null, { status }))
