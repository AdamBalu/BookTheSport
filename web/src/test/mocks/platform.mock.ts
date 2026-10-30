import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CreateCentreDto,
  ErrorCode,
  PlatformCentreDto,
  PlatformCentrePage,
  PlatformCentreSummaryDto,
  PlatformMeDto,
} from 'src/api/model'

const PLATFORM_URL = 'http://localhost/api/platform'
const ME_URL = `${PLATFORM_URL}/me`
const CENTRES_URL = `${PLATFORM_URL}/centres`
const SUMMARY_URL = `${CENTRES_URL}/summary`
const CENTRE_URL = `${CENTRES_URL}/:centreId`

const platformAdminMe: PlatformMeDto = { email: 'provoz@bookthesport.test', firstName: null, lastName: null }

const centre = (id: string, fields: Partial<PlatformCentreDto>): PlatformCentreDto => ({
  id: `a1b2c3d4-0000-4000-8000-00000000000${id}`,
  name: '',
  slug: '',
  customDomain: null,
  webHost: '',
  status: 'active',
  suspendedAt: null,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  adminStatus: 'active',
  createdAt: '2026-09-01T08:00:00.000Z',
  ...fields,
})

// Mirrors screen-platform-centres: three active centres (one on its own domain) and one suspended since 1. 10.
export const jihRow = centre('1', { name: 'Sportcentrum Jih', slug: 'jih', webHost: 'jih.bookthesport.test' })
const kopecRow = centre('2', {
  name: 'Hala Na Kopci',
  slug: 'kopec',
  customDomain: 'rezervace.halanakopci.cz',
  webHost: 'rezervace.halanakopci.cz',
  adminStatus: 'invited',
})
const severRow = centre('3', {
  name: 'Fit Aréna Sever',
  slug: 'sever',
  webHost: 'sever.bookthesport.test',
  currency: 'EUR',
  defaultLanguage: 'en',
  timezone: 'Europe/Bratislava',
})
export const lipovaRow = centre('4', {
  name: 'Tenisový klub Lipová',
  slug: 'lipova',
  webHost: 'lipova.bookthesport.test',
  status: 'suspended',
  suspendedAt: '2026-10-01T08:00:00.000Z',
  adminStatus: 'none',
})
const centres = [kopecRow, severRow, jihRow, lipovaRow]

/** GET /platform/me answers the caller, or fails like the api does for a non-admin (404) or no second factor. */
export const platformMeHandler = (answer: PlatformMeDto | { status: number; code: ErrorCode } = platformAdminMe) =>
  http.get(ME_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    if ('status' in answer) return failure(answer.status, answer.code)
    return HttpResponse.json<PlatformMeDto>(answer)
  })

/** GET /platform/centres filters the rows by `status` and `search` as the api does; `onQuery` sees each query. */
export const centresListHandler = (onQuery: (params: URLSearchParams) => void = () => undefined) =>
  http.get(CENTRES_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const params = new URL(request.url).searchParams
    onQuery(params)
    const status = params.get('status')
    const search = params.get('search')?.toLocaleLowerCase()
    const data = centres
      .filter((row) => status === null || row.status === status)
      .filter((row) => !search || `${row.name} ${row.webHost}`.toLocaleLowerCase().includes(search))
    return HttpResponse.json<PlatformCentrePage>({
      data,
      pageSize: 100,
      pageNumber: 0,
      pageCount: 1,
      total: data.length,
    })
  })

export const centresListFailsHandler = () => http.get(CENTRES_URL, () => failure(500, 'INTERNAL'))

export const centresSummaryHandler = (summary: PlatformCentreSummaryDto = { active: 3, suspended: 1 }) =>
  http.get(SUMMARY_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json<PlatformCentreSummaryDto>(summary)
  })

/** POST /platform/centres hands the body to `onBody`; `invited: false` answers like a failed invitation step. */
export const createCentreHandler = (onBody: (body: CreateCentreDto) => void, invited = true) =>
  http.post(CENTRES_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as CreateCentreDto
    onBody(body)
    return HttpResponse.json<PlatformCentreDto>(
      centre('5', {
        name: body.name,
        slug: body.slug,
        customDomain: body.customDomain,
        webHost: body.customDomain ?? `${body.slug}.bookthesport.test`,
        adminStatus: invited ? 'invited' : 'none',
      }),
      { status: 201 },
    )
  })

export const createCentreFailsHandler = (status: number, code: ErrorCode, details?: string[]) =>
  http.post(CENTRES_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json({ statusCode: status, code, message: code, details }, { status })
  })

/** POST /platform/centres/:id/suspend or /reactivate hands the id to `onCall`. */
export const centreStatusHandler = (action: 'suspend' | 'reactivate', onCall: (id: string) => void) =>
  http.post(`${CENTRE_URL}/${action}`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall(String(params.centreId))
    const row = centres.find(({ id }) => id === params.centreId) ?? jihRow
    return HttpResponse.json<PlatformCentreDto>({
      ...row,
      status: action === 'suspend' ? 'suspended' : 'active',
      suspendedAt: action === 'suspend' ? '2026-10-30T09:00:00.000Z' : null,
    })
  })

/** POST /platform/centres/:id/admin-invitation hands the id and body to `onInvite`. */
export const inviteAdminHandler = (onInvite: (id: string, body: unknown) => void) =>
  http.post(`${CENTRE_URL}/admin-invitation`, async ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onInvite(String(params.centreId), await request.json())
    return new HttpResponse(null, { status: 204 })
  })

export const inviteAdminFailsHandler = (status: number, code: ErrorCode) =>
  http.post(`${CENTRE_URL}/admin-invitation`, () => failure(status, code))
