import { delay, http, HttpResponse } from 'msw'

import { CentreModule } from 'src/api/model'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CentreRestoreDto,
  CentreSnapshotDto,
  CentreSnapshotPage,
  CreateCentreDto,
  CreateRestoreDto,
  ErrorCode,
  PlatformCentreDto,
  PlatformCentreModuleDto,
  PlatformCentreModulesDto,
  PlatformCentrePage,
  PlatformCentreSummaryDto,
  PlatformMeDto,
  PutCentreModuleReqDto,
} from 'src/api/model'

const PLATFORM_URL = 'http://localhost/api/platform'
const ME_URL = `${PLATFORM_URL}/me`
const CENTRES_URL = `${PLATFORM_URL}/centres`
const SUMMARY_URL = `${CENTRES_URL}/summary`
const CENTRE_URL = `${CENTRES_URL}/:centreId`
const SNAPSHOTS_URL = `${CENTRE_URL}/snapshots`
const MODULES_URL = `${CENTRE_URL}/modules`
const MODULE_URL = `${MODULES_URL}/:module`
const RESTORES_URL = `${PLATFORM_URL}/restores`

const platformAdminMe: PlatformMeDto = {
  email: 'provoz@bookthesport.test',
  firstName: null,
  lastName: null,
  centreBaseDomain: 'bookthesport.test',
}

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
  modulesOff: [],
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
export const preliveRow = centre('5', {
  name: 'Squash Club Ostrov',
  slug: 'ostrov',
  webHost: 'ostrov.bookthesport.test',
  status: 'prelive',
})

const centres = [kopecRow, severRow, jihRow, lipovaRow]

/** GET /platform/me answers the caller (with `fields` over the default admin), or fails like the api does for a non-admin (404) or no second factor. */
export const platformMeHandler = (
  answer: Partial<PlatformMeDto> | { status: number; code: ErrorCode } = {},
  onCall: () => void = () => undefined,
) =>
  http.get(ME_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall()
    if ('status' in answer) return failure(answer.status, answer.code)
    return HttpResponse.json<PlatformMeDto>({ ...platformAdminMe, ...answer })
  })

/** GET /platform/centres filters the rows by `status` and `search` as the api does; `onQuery` sees each query. */
export const centresListHandler = (onQuery: (params: URLSearchParams) => void = () => undefined, listed = centres) =>
  http.get(CENTRES_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const params = new URL(request.url).searchParams
    onQuery(params)
    const status = params.get('status')
    const search = params.get('search')?.toLocaleLowerCase()
    const data = listed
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

/** GET /platform/centres: no suspended centre, and the full list only after `ms`, so a filter change shows the
 * previous result as a placeholder meanwhile. */
export const centresListSlowHandler = (ms: number) =>
  http.get(CENTRES_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const suspended = new URL(request.url).searchParams.get('status') === 'suspended'
    if (!suspended) await delay(ms)
    const data = suspended ? [] : centres
    return HttpResponse.json<PlatformCentrePage>({
      data,
      pageSize: 100,
      pageNumber: 0,
      pageCount: 1,
      total: data.length,
    })
  })

export const centresListFailsHandler = () => http.get(CENTRES_URL, () => failure(500, 'INTERNAL'))

export const centresListEmptyHandler = () =>
  http.get(CENTRES_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json<PlatformCentrePage>({ data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 })
  })

export const centresSummaryHandler = (summary: PlatformCentreSummaryDto = { active: 3, suspended: 1, prelive: 0 }) =>
  http.get(SUMMARY_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json<PlatformCentreSummaryDto>(summary)
  })

export const centresSummaryFailsHandler = () => http.get(SUMMARY_URL, () => failure(500, 'INTERNAL'))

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

/** POST /platform/centres/:id/admin-two-factor-reset hands the id and body to `onReset`. */
export const resetAdminTwoFactorHandler = (onReset: (id: string, body: unknown) => void) =>
  http.post(`${CENTRE_URL}/admin-two-factor-reset`, async ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onReset(String(params.centreId), await request.json())
    return new HttpResponse(null, { status: 204 })
  })

export const resetAdminTwoFactorFailsHandler = (status: number, code: ErrorCode) =>
  http.post(`${CENTRE_URL}/admin-two-factor-reset`, () => failure(status, code))

const snapshot = (id: string, fields: Partial<CentreSnapshotDto>): CentreSnapshotDto => ({
  id: `b2c3d4e5-0000-4000-8000-00000000000${id}`,
  kind: 'manual',
  status: 'ready',
  byteSize: null,
  createdAt: '2026-10-29T21:10:00.000Z',
  finishedAt: '2026-10-29T21:11:00.000Z',
  expiresAt: '2026-11-28T21:11:00.000Z',
  failureCode: null,
  ...fields,
})

// Mirrors the restore dialog of screen-platform-centres (Prague clock), newest first, plus a running export, a
// failed one and an expired one, which the dialog never offers.
export const lipovaSnapshots = [
  snapshot('7', { status: 'running', createdAt: '2026-10-30T08:00:00.000Z', finishedAt: null, expiresAt: null }),
  snapshot('1', { byteSize: 48_000_000, createdAt: '2026-10-29T21:10:00.000Z' }),
  snapshot('8', { status: 'failed', createdAt: '2026-10-20T08:00:00.000Z', failureCode: 'INTERRUPTED' }),
  snapshot('2', { byteSize: 46_000_000, createdAt: '2026-10-15T06:00:00.000Z' }),
  snapshot('3', { kind: 'pre_restore', byteSize: 45_000_000, createdAt: '2026-10-01T16:42:00.000Z' }),
  snapshot('9', { status: 'expired', createdAt: '2026-09-01T08:00:00.000Z' }),
]

/** GET /platform/centres/:id/snapshots answers `snapshots` for every centre; `onQuery` sees the centre and query. */
export const snapshotsListHandler = (
  snapshots: CentreSnapshotDto[] = lipovaSnapshots,
  onQuery: (centreId: string, params: URLSearchParams) => void = () => undefined,
) =>
  http.get(SNAPSHOTS_URL, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onQuery(String(params.centreId), new URL(request.url).searchParams)
    return HttpResponse.json<CentreSnapshotPage>({
      data: snapshots,
      pageSize: 100,
      pageNumber: 0,
      pageCount: 1,
      total: snapshots.length,
    })
  })

/** POST /platform/centres/:id/snapshots hands the id to `onCall` and answers the running export (202). */
export const exportCentreHandler = (onCall: (id: string) => void) =>
  http.post(SNAPSHOTS_URL, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall(String(params.centreId))
    return HttpResponse.json<CentreSnapshotDto>(
      snapshot('6', { status: 'running', createdAt: '2026-10-30T09:00:00.000Z', finishedAt: null, expiresAt: null }),
      { status: 202 },
    )
  })

export const exportCentreFailsHandler = (status: number, code: ErrorCode) =>
  http.post(SNAPSHOTS_URL, () => failure(status, code))

const restoreJob = (fields: Partial<CentreRestoreDto>): CentreRestoreDto => ({
  id: 'c3d4e5f6-0000-4000-8000-000000000001',
  centreId: lipovaRow.id,
  snapshotId: '',
  status: 'running',
  failureCode: null,
  createdAt: '2026-10-30T09:00:00.000Z',
  finishedAt: null,
  ...fields,
})

/**
 * POST /platform/restores answers a running job (202) and hands the body to `onStart`; GET /platform/restores/:id
 * then answers `polls` one by one (the last one repeats; `'error'` is a 500) and hands each poll's id to `onPoll`.
 */
export const restoreHandlers = (
  polls: (Pick<CentreRestoreDto, 'status' | 'failureCode'> | 'error')[],
  onStart: (body: CreateRestoreDto) => void = () => undefined,
  onPoll: (id: string) => void = () => undefined,
) => {
  let poll = 0
  let snapshotId = ''
  return [
    http.post(RESTORES_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as CreateRestoreDto
      snapshotId = body.snapshotId
      onStart(body)
      return HttpResponse.json<CentreRestoreDto>(restoreJob({ snapshotId }), { status: 202 })
    }),
    http.get(`${RESTORES_URL}/:restoreId`, ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      onPoll(String(params.restoreId))
      const answer = polls[Math.min(poll, polls.length - 1)] ?? { status: 'running', failureCode: null }
      poll += 1
      if (answer === 'error') return failure(500, 'INTERNAL')
      const finishedAt = answer.status === 'running' ? null : '2026-10-30T09:01:00.000Z'
      return HttpResponse.json<CentreRestoreDto>(restoreJob({ snapshotId, ...answer, finishedAt }))
    }),
  ]
}

export const restoreStartFailsHandler = (status: number, code: ErrorCode) =>
  http.post(RESTORES_URL, () => failure(status, code))

const moduleRow = (module: CentreModule, fields: Partial<PlatformCentreModuleDto> = {}): PlatformCentreModuleDto => ({
  module,
  enabled: true,
  blockedBy: [],
  blockReason: null,
  live: [],
  ...fields,
})

const MODULE_ORDER = Object.values(CentreModule)

/** The eight rows in the api's order, all on and free but for the `rows` given. */
export const centreModules = (rows: Partial<Record<CentreModule, Partial<PlatformCentreModuleDto>>> = {}) => ({
  modules: MODULE_ORDER.map((module) => moduleRow(module, rows[module])),
})

type ModulesRefusal = { status: number; code: ErrorCode; details?: string[] } | 'network'

/**
 * GET and PUT /platform/centres/:centreId/modules over one remembered set, as the api: a PUT that's let through flips
 * its row and answers the whole set. `refuse` answers instead, once per value in it.
 */
export const centreModulesHandlers = (
  initial: PlatformCentreModulesDto = centreModules(),
  {
    refuse = [],
    onPut = () => undefined,
  }: { refuse?: ModulesRefusal[]; onPut?: (module: string, enabled: boolean) => void } = {},
) => {
  let current = initial
  const pending = [...refuse]
  return [
    http.get(MODULES_URL, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      return HttpResponse.json<PlatformCentreModulesDto>(current)
    }),
    http.put<{ module: string }, PutCentreModuleReqDto>(MODULE_URL, async ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const { enabled } = await request.json()
      onPut(params.module, enabled)
      const refusal = pending.shift()
      if (refusal === 'network') return HttpResponse.error()
      if (refusal) return failure(refusal.status, refusal.code, refusal.details)
      current = {
        modules: current.modules.map((row) => (row.module === params.module ? { ...row, enabled, live: [] } : row)),
      }
      return HttpResponse.json<PlatformCentreModulesDto>(current)
    }),
  ]
}

/** GET /platform/centres/:centreId/modules fails until `recover()`, then answers. */
export const centreModulesReadFails = () => {
  let failing = true
  return {
    recover: () => {
      failing = false
    },
    handler: http.get(MODULES_URL, () =>
      failing ? failure(500, 'INTERNAL') : HttpResponse.json<PlatformCentreModulesDto>(centreModules()),
    ),
  }
}

/** GET /platform/centres/:centreId/modules never answers within a test. */
export const centreModulesSlowHandler = () =>
  http.get(MODULES_URL, async () => {
    await delay('infinite')
    return HttpResponse.json<PlatformCentreModulesDto>(centreModules())
  })
