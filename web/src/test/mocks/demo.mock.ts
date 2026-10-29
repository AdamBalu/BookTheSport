// agent-stack:sample-feature (deletable) — scenario handlers of the sample feature; remove with features/demo/.
import { http, HttpResponse } from 'msw'

import type { DemoItemDto, GetManyAndCount } from 'src/api/model'

const ITEMS_URL = 'http://localhost/api/demo/items'

const itemsData: DemoItemDto[] = [
  { id: 1, name: 'Tennis court 1', createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z' },
  { id: 2, name: 'Padel court 2', createdAt: '2026-09-02T08:00:00.000Z', updatedAt: '2026-09-02T08:00:00.000Z' },
]

const paginated = (data: DemoItemDto[], pageSize = 10, pageNumber = 0): GetManyAndCount => ({
  data,
  pageSize,
  pageNumber,
  pageCount: Math.ceil(data.length / pageSize),
  total: data.length,
})

const isAuthorized = (request: Request) => request.headers.get('Authorization')?.startsWith('Bearer ') === true

export const demoHandlers = [
  http.get(ITEMS_URL, ({ request }) => {
    if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
    return HttpResponse.json(paginated(itemsData))
  }),
]

/** POST succeeds and hands the request body to `onBody`. */
export const createItemHandler = (onBody: (body: unknown) => void) =>
  http.post(ITEMS_URL, async ({ request }) => {
    if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
    const body: unknown = await request.json()
    onBody(body)
    return HttpResponse.json<DemoItemDto>(
      { id: 3, name: 'Squash court 3', createdAt: '2026-09-03T08:00:00.000Z', updatedAt: '2026-09-03T08:00:00.000Z' },
      { status: 201 },
    )
  })

export const createItemFailsHandler = http.post(ITEMS_URL, () => new HttpResponse(null, { status: 500 }))
