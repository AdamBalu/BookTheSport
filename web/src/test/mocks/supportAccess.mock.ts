import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  ApproveSupportGrantReqDto,
  CreateSupportRequestReqDto,
  ErrorCode,
  PlatformSupportRequestDto,
  SupportGrantDto,
} from 'src/api/model'

const API_URL = 'http://localhost/api'
const GRANTS_URL = `${API_URL}/support-grants`
const GRANT_URL = `${GRANTS_URL}/:grantId`
const REQUESTS_URL = `${API_URL}/platform/support-requests`
const CENTRE_REQUESTS_URL = `${API_URL}/platform/centres/:centreId/support-requests`

// The specs freeze the clock here: Friday 30. 10. 2026, 11:00 in Prague.
export const SUPPORT_NOW = '2026-10-30T10:00:00Z'

const grant = (id: string, fields: Partial<SupportGrantDto>): SupportGrantDto => ({
  id: `c5000000-0000-4000-8000-00000000000${id}`,
  grantee: { name: 'Jana Svobodová', email: 'jana.svobodova@bookthesport.test' },
  reason: '',
  requestedAt: '2026-10-30T08:40:00Z',
  state: 'pending',
  validUntil: null,
  approvedByName: null,
  ...fields,
})

// Mirrors G-S1: one pending request, one active grant, and a history of each ending.
export const pendingGrant = grant('1', {
  reason: 'Centrum hlásí, že platby na recepci z 29. 10. nesedí s rezervacemi.',
})
export const activeGrant = grant('2', {
  grantee: { name: 'Lukáš Horák', email: 'lukas.horak@bookthesport.test' },
  reason: 'Zákaznice hlásí, že v účtu nevidí rezervaci z 28. 10.',
  requestedAt: '2026-10-29T12:50:00Z',
  state: 'active',
  validUntil: '2026-11-01T13:00:00Z',
  approvedByName: 'Martin Svoboda',
})
const historyGrants = [
  grant('3', {
    grantee: { name: 'Lukáš Horák', email: 'lukas.horak@bookthesport.test' },
    reason: 'Nefunguje přihlášení zákazníka po změně e-mailu',
    requestedAt: '2026-10-10T14:20:00Z',
    state: 'expired',
    validUntil: '2026-10-12T14:25:00Z',
    approvedByName: 'Martin Svoboda',
  }),
  grant('4', { reason: 'Kontrola importu zákazníků', requestedAt: '2026-10-03T07:05:00Z', state: 'declined' }),
  grant('5', { reason: 'Dotaz na rezervaci zákazníka', requestedAt: '2026-09-02T06:40:00Z', state: 'expired' }),
]
export const allGrants = [pendingGrant, activeGrant, ...historyGrants]

/** GET /support-grants answers `grants()` (re-read on every call). */
export const supportGrantsHandler = (grants: () => SupportGrantDto[]) =>
  http.get(GRANTS_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(grants()) : unauthorized()))

/** POST /support-grants/:id/approve hands the id and body to `onCall` and answers the grant as active. */
export const approveHandler = (onCall: (id: string, body: ApproveSupportGrantReqDto) => void) =>
  http.post(`${GRANT_URL}/approve`, async ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as ApproveSupportGrantReqDto
    onCall(String(params.grantId), body)
    return HttpResponse.json<SupportGrantDto>({ ...pendingGrant, state: 'active', validUntil: '2026-10-31T10:00:00Z' })
  })

/** POST /support-grants/:id/decline or /revoke hands the id to `onCall`, or fails with `error`. */
export const grantActionHandler = (
  action: 'decline' | 'revoke',
  onCall: (id: string) => void,
  error?: { status: number; code: ErrorCode },
) =>
  http.post(`${GRANT_URL}/${action}`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall(String(params.grantId))
    if (error) return failure(error.status, error.code)
    return HttpResponse.json<SupportGrantDto>({
      ...(action === 'decline' ? pendingGrant : activeGrant),
      state: action === 'decline' ? 'declined' : 'revoked',
    })
  })

const request = (id: string, fields: Partial<PlatformSupportRequestDto>): PlatformSupportRequestDto => ({
  id: `c6000000-0000-4000-8000-00000000000${id}`,
  centre: { id: 'a1b2c3d4-0000-4000-8000-000000000001', slug: 'jih', name: 'Sportcentrum Jih' },
  state: 'pending',
  reason: '',
  requestedAt: '2026-10-30T08:40:00Z',
  validUntil: null,
  centreUrl: 'http://jih.bookthesport.test',
  ...fields,
})

// Mirrors G-S2 Moje žádosti: an approved grant at jih, a pending request at Hala Na Kopci, a declined one at sever.
export const myRequests: PlatformSupportRequestDto[] = [
  request('1', {
    reason: 'Zákaznice nevidí rezervaci z 28. 10.',
    requestedAt: '2026-10-29T12:50:00Z',
    state: 'active',
    validUntil: '2026-11-01T13:00:00Z',
  }),
  request('2', {
    centre: { id: 'a1b2c3d4-0000-4000-8000-000000000002', slug: 'kopec', name: 'Hala Na Kopci' },
    reason: 'Zdvojené profily po importu',
    centreUrl: 'http://rezervace.halanakopci.cz',
  }),
  request('3', {
    centre: { id: 'a1b2c3d4-0000-4000-8000-000000000003', slug: 'sever', name: 'Fit Aréna Sever' },
    reason: 'Dotaz na import zákazníků',
    requestedAt: '2026-10-03T07:05:00Z',
    state: 'declined',
    centreUrl: 'http://sever.bookthesport.test',
  }),
]

/** GET /platform/support-requests answers `requests()`. */
export const myRequestsHandler = (requests: () => PlatformSupportRequestDto[]) =>
  http.get(REQUESTS_URL, ({ request: req }) => (isAuthorized(req) ? HttpResponse.json(requests()) : unauthorized()))

/** POST /platform/centres/:id/support-requests hands the id and body to `onCall`, or fails with `error`. */
export const createRequestHandler = (
  onCall: (centreId: string, body: CreateSupportRequestReqDto) => void,
  error?: { status: number; code: ErrorCode },
) =>
  http.post(CENTRE_REQUESTS_URL, async ({ request: req, params }) => {
    if (!isAuthorized(req)) return unauthorized()
    const body = (await req.json()) as CreateSupportRequestReqDto
    onCall(String(params.centreId), body)
    if (error) return failure(error.status, error.code)
    return HttpResponse.json<PlatformSupportRequestDto>(request('9', { reason: body.reason }), { status: 201 })
  })
