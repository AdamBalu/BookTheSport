import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CustomerListQueryDto,
  CustomerRowDto,
  CustomerRowPage,
  DuplicatePairPage,
  ErrorCode,
  MergePreviewDto,
  MergeResultDto,
  ProfileSideDto,
} from 'src/api/model'

const CUSTOMERS_URL = 'http://localhost/api/customers'

const STUDENTI_ID = '9c1c0000-0000-4000-8000-000000010001'

export const row = (id: string, fields: Partial<CustomerRowDto>): CustomerRowDto => ({
  id: `c2000000-0000-4000-8000-000000000${id}`,
  customerNumber: id,
  firstName: 'Jana',
  lastName: 'Nováková',
  phoneE164: null,
  email: null,
  hasAccount: false,
  groups: [],
  owedMinor: 0,
  creditMinor: 0,
  standing: null,
  lastVisitDate: null,
  bookingCount: 0,
  ...fields,
})

// Mirrors the customers seed (§10.1) at jih: Eva and Jana in Studenti, a member with a debt, the Černý pair.
export const evaRow = row('203', {
  firstName: 'Eva',
  lastName: 'Svobodová',
  phoneE164: '+420605987654',
  groups: [{ groupId: STUDENTI_ID, name: 'Studenti', joinRule: 'desk_verified', validUntil: '2026-12-31' }],
  owedMinor: 15000,
  creditMinor: 0,
  standing: 'limited',
  lastVisitDate: '2026-10-30',
  bookingCount: 9,
})
export const janaRow = row('101', {
  phoneE164: '+420604123456',
  email: 'test-customer@example.com',
  hasAccount: true,
  groups: [{ groupId: STUDENTI_ID, name: 'Studenti', joinRule: 'desk_verified', validUntil: '2027-09-30' }],
  lastVisitDate: '2026-10-29',
  bookingCount: 12,
})
const tomasRow = row('301', {
  firstName: 'Tomáš',
  lastName: 'Černý',
  phoneE164: '+420731222333',
  lastVisitDate: '2026-03-12',
  bookingCount: 2,
})
export const listRows = [evaRow, janaRow, tomasRow]

export const page = (data: CustomerRowDto[], fields: Partial<CustomerRowPage> = {}): CustomerRowPage => ({
  data,
  pageSize: 50,
  pageNumber: 0,
  pageCount: 1,
  total: data.length,
  centreTotal: 4812,
  ...fields,
})

/** POST /customers/list answers `result(body)` and hands every body to `onBody`. */
export const listHandler = (
  result: (body: CustomerListQueryDto) => CustomerRowPage | Promise<CustomerRowPage> = () => page(listRows),
  onBody: (body: CustomerListQueryDto) => void = () => undefined,
) =>
  http.post(`${CUSTOMERS_URL}/list`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as CustomerListQueryDto
    onBody(body)
    return HttpResponse.json<CustomerRowPage>(await result(body))
  })

export const side = (id: string, fields: Partial<ProfileSideDto>): ProfileSideDto => ({
  id: `c2000000-0000-4000-8000-000000000${id}`,
  customerNumber: id,
  firstName: 'Tomáš',
  lastName: 'Černý',
  phoneE164: '+420731222333',
  email: null,
  hasAccount: false,
  createdAt: '2025-05-14T09:00:00.000Z',
  bookingCount: 2,
  ...fields,
})

// The seed's pair: the desk Tomáš Černý (older) and test-customer-dup Tomas Cerny with an account.
export const tomasDesk = side('301', {})
export const tomasAccount = side('108', {
  firstName: 'Tomas',
  lastName: 'Cerny',
  email: 'test-customer-dup@example.com',
  hasAccount: true,
  createdAt: '2026-10-29T08:00:00.000Z',
  bookingCount: 1,
})

export const pairs = (count: number, pair = { a: tomasDesk, b: tomasAccount }): DuplicatePairPage => ({
  data: count > 0 ? [{ ...pair, reason: 'same_phone' }] : [],
  pageSize: 1,
  pageNumber: 0,
  pageCount: count,
  total: count,
})

/** GET /customers/duplicates answers `result()` (re-read per call). */
export const duplicatesHandler = (result: () => DuplicatePairPage) =>
  http.get(`${CUSTOMERS_URL}/duplicates`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(result()) : unauthorized(),
  )

/** POST /customers/duplicates/dismissals hands the body to `onBody`. */
export const dismissHandler = (onBody: (body: { profileIds: string[] }) => void) =>
  http.post(`${CUSTOMERS_URL}/duplicates/dismissals`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody((await request.json()) as { profileIds: string[] })
    return new HttpResponse(null, { status: 204 })
  })

export const preview = (survivor: ProfileSideDto, duplicate: ProfileSideDto, fields: Partial<MergePreviewDto> = {}) =>
  ({
    survivor,
    duplicate,
    allowed: true,
    refusal: null,
    moves: { bookings: 2, orders: 2, memberships: 0, notes: 0, watches: 0 },
    revokedMemberships: 0,
    fills: [],
    carriesBlock: false,
    ...fields,
  }) satisfies MergePreviewDto

/** GET /customers/:survivorId/merge-preview answers `result(survivorId, duplicateId)`. */
export const previewHandler = (result: (survivorId: string, duplicateId: string) => MergePreviewDto) =>
  http.get(`${CUSTOMERS_URL}/:survivorId/merge-preview`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    const duplicateId = new URL(request.url).searchParams.get('duplicateId') ?? ''
    return HttpResponse.json(result(String(params.survivorId), duplicateId))
  })

/** POST /customers/:survivorId/merge hands the survivor and the body to `onMerge`. */
export const mergeHandler = (onMerge: (survivorId: string, body: { duplicateId: string }) => void) =>
  http.post(`${CUSTOMERS_URL}/:survivorId/merge`, async ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as { duplicateId: string }
    onMerge(String(params.survivorId), body)
    return HttpResponse.json<MergeResultDto>({ survivorId: String(params.survivorId), moved: { bookings: 2 } })
  })

export const mergeFailsHandler = (status: number, code: ErrorCode) =>
  http.post(`${CUSTOMERS_URL}/:survivorId/merge`, () => failure(status, code))
