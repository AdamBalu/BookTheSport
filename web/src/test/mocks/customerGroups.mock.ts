import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CreateCustomerGroupDto,
  CustomerGroupDto,
  CustomerGroupPage,
  ErrorCode,
  GroupValidityDto,
  GroupValidityImpactDto,
  UpdateCustomerGroupDto,
} from 'src/api/model'

const GROUPS_URL = 'http://localhost/api/pricing/customer-groups'
const GROUP_URL = `${GROUPS_URL}/:groupId`
const ARCHIVED_AT = '2026-10-20T10:00:00.000Z'
const DEFAULT_PAGE_SIZE = 100

const rule = (kind: GroupValidityDto['kind'], fields: Partial<GroupValidityDto> = {}): GroupValidityDto => ({
  kind,
  untilDate: null,
  untilMmdd: null,
  months: null,
  ...fields,
})

const group = (n: number, name: string, fields: Partial<CustomerGroupDto>): CustomerGroupDto => ({
  id: `c9000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  name,
  isDefault: false,
  joinRule: 'manual',
  validity: rule('permanent'),
  memberCount: 0,
  sortOrder: n,
  archivedAt: null,
  ...fields,
})

// Mirrors screen-admin-customer-groups (the mockup's rows and counts).
export const vsichni = group(0, 'Všichni', { isDefault: true, joinRule: 'automatic', memberCount: 4812 })
export const studenti = group(1, 'Studenti', {
  joinRule: 'desk_verified',
  validity: rule('document'),
  memberCount: 612,
})
export const clenove = group(2, 'Členové', { memberCount: 148 })
export const membershipGroup = group(6, 'Klub', { joinRule: 'membership', memberCount: 148 })
export const vsLiga = group(3, 'VŠ liga', {
  validity: rule('until_date', { untilDate: '2027-06-30' }),
  memberCount: 36,
})
export const seniori = group(4, 'Senioři 65+', { joinRule: 'desk_verified', memberCount: 94 })
export const juniori = group(5, 'Junioři', {
  validity: rule('months', { months: 12 }),
  memberCount: 7,
  archivedAt: ARCHIVED_AT,
})

// A centre's long archived tail, beyond one page of the list.
export const archivedGroups = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    group(100 + index, `Archiv ${String(index)}`, { archivedAt: ARCHIVED_AT }),
  )

const DEFAULT_IMPACT: GroupValidityImpactDto = {
  memberCount: 612,
  endEarlierCount: 41,
  endedCount: 0,
  uniformValidUntil: '2027-06-30',
  recomputable: true,
  conflictCount: 0,
}

type Call = { method: string; path: string; search: string; body: unknown }

type Failure = { status: number; code: ErrorCode }

// The api's groups as one mutable list; every call is kept (with its query), the next write can be made to fail,
// `/impact` can keep failing, and every answer can be held back until `hold` settles.
export const groupsStore = (seed: CustomerGroupDto[] = [vsichni, studenti, clenove, vsLiga, seniori]) => {
  const groups = seed.map((row) => ({ ...row }))
  const calls: Call[] = []
  const state: {
    failNext?: Failure
    impactFailure?: Failure
    hold?: Promise<unknown>
    impact: GroupValidityImpactDto
  } = { impact: DEFAULT_IMPACT }

  const guarded =
    (answer: (request: Request, groupId: string, body: unknown) => object | undefined, status = 200) =>
    async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
      if (!isAuthorized(request)) return unauthorized()
      const url = new URL(request.url)
      const body: unknown = request.method === 'GET' ? null : await request.json().catch(() => null)
      calls.push({ method: request.method, path: url.pathname, search: url.search, body })
      await state.hold
      if (request.method === 'GET' && url.pathname.endsWith('/impact') && state.impactFailure) {
        return failure(state.impactFailure.status, state.impactFailure.code)
      }
      const pending = request.method === 'GET' ? undefined : state.failNext
      if (pending) {
        state.failNext = undefined
        return failure(pending.status, pending.code)
      }
      const result = answer(request, typeof params.groupId === 'string' ? params.groupId : '', body)
      return result ? HttpResponse.json(result, { status }) : failure(404, 'NOT_FOUND')
    }
  const find = (id: string) => groups.find((row) => row.id === id)
  const archived = (id: string, at: string | null) => {
    const row = find(id)
    if (row) row.archivedAt = at
    return row
  }

  const handlers = [
    http.get(
      GROUPS_URL,
      guarded((request): CustomerGroupPage => {
        const query = new URL(request.url).searchParams
        const all = query.get('includeArchived') === 'true'
        const pageSize = Number(query.get('pageSize') ?? DEFAULT_PAGE_SIZE)
        const pageNumber = Number(query.get('pageNumber') ?? 0)
        const rows = groups.filter((row) => all || row.archivedAt === null)
        return {
          data: rows.slice(pageNumber * pageSize, (pageNumber + 1) * pageSize),
          pageSize,
          pageNumber,
          pageCount: Math.ceil(rows.length / pageSize),
          total: rows.length,
        }
      }),
    ),
    http.post(
      GROUPS_URL,
      guarded((_, __, body) => {
        const created = { ...group(groups.length + 10, '', {}), ...(body as CreateCustomerGroupDto) }
        groups.push(created)
        return created
      }, 201),
    ),
    http.patch(
      GROUP_URL,
      guarded((_, id, body) => {
        const row = find(id)
        const { name, validity } = body as UpdateCustomerGroupDto
        if (row) Object.assign(row, name === undefined ? {} : { name }, validity ? { validity } : {})
        return row
      }),
    ),
    http.get(
      `${GROUP_URL}/impact`,
      guarded(() => state.impact),
    ),
    http.post(
      `${GROUP_URL}/archive`,
      guarded((_, id) => archived(id, ARCHIVED_AT)),
    ),
    http.post(
      `${GROUP_URL}/restore`,
      guarded((_, id) => archived(id, null)),
    ),
  ]

  const sent = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.path === path).map((call) => call.body)
  return { groups, handlers, calls, sent, state }
}
