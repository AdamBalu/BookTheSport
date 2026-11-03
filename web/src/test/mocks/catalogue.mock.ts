import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  ActivityDto,
  ActivityPage,
  AddOnDto,
  AddOnPage,
  CourtSurface,
  CreateActivityDto,
  CreateResourceDto,
  ErrorCode,
  ResourceDto,
  ResourcePage,
  UpdateActivityDto,
  UpdateAddOnDto,
} from 'src/api/model'

const API = 'http://localhost/api/catalogue'
const ACTIVITIES_URL = `${API}/activities`
const ACTIVITY_URL = `${ACTIVITIES_URL}/:activityId`
const ADD_ONS_URL = `${ACTIVITY_URL}/add-ons`
const RESOURCES_URL = `${API}/resources`
const RESOURCE_URL = `${RESOURCES_URL}/:resourceId`
const ADD_ON_URL = `${API}/add-ons/:addOnId`

const SURFACE_ORDER: CourtSurface[] = [
  'clay',
  'carpet',
  'concrete',
  'hard',
  'artificial_grass',
  'wood',
  'sand',
  'other',
]
const uuid = (kind: number, n: number) => `ca7a0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

type ActivityRow = Omit<ActivityDto, 'resourceCount' | 'surfaces' | 'season'>

const activity = (n: number, name: string, fields: Partial<ActivityRow> = {}): ActivityRow => ({
  id: uuid(1, n),
  sportPreset: null,
  racket: false,
  name,
  sortOrder: n,
  slotMinutes: 60,
  minMinutes: 60,
  maxMinutes: 120,
  offeredMinutes: [60, 120],
  horizonDays: 14,
  defaultPickMode: 'calendar',
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
  bookable: true,
  paymentMethods: ['gateway', 'credit', 'pass', 'voucher'],
  archivedAt: null,
  ...fields,
})

// Mirrors the api seed for jih (prisma/seed/catalogue.seed.ts, design §9).
export const SQUASH = uuid(1, 1)
const BADMINTON = uuid(1, 2)
export const TENIS = uuid(1, 4)
export const NOHEJBAL = uuid(1, 6)
const jihActivities = [
  activity(1, 'Squash', {
    sportPreset: 'squash',
    racket: true,
    slotMinutes: 30,
    minMinutes: 30,
    offeredMinutes: [30, 60, 90, 120],
  }),
  activity(2, 'Badminton', {
    sportPreset: 'badminton',
    racket: true,
    slotMinutes: 30,
    offeredMinutes: [60, 90, 120],
    defaultPickMode: 'time_slots',
  }),
  activity(3, 'Padel', {
    sportPreset: 'padel',
    racket: true,
    slotMinutes: 30,
    maxMinutes: 90,
    offeredMinutes: [60, 90],
    defaultPickMode: 'time_slots',
  }),
  activity(4, 'Tenis', { sportPreset: 'tennis', racket: true }),
  activity(5, 'Beach volejbal', { sportPreset: 'beach_volleyball' }),
  activity(6, 'Nohejbal', { sportPreset: 'nohejbal' }),
]

const court = (n: number, name: string, activityIds: string[], fields: Partial<ResourceDto> = {}): ResourceDto => ({
  id: uuid(2, n),
  name,
  sortOrder: n,
  activityIds,
  surface: null,
  surfaceName: null,
  indoor: true,
  floodlights: false,
  season: null,
  archivedAt: null,
  ...fields,
})
const courts = (from: number, count: number, activityId: string, fields: Partial<ResourceDto>) =>
  Array.from({ length: count }, (_, i) => court(from + i, `Kurt ${String(i + 1)}`, [activityId], fields))

export const HRISTE = uuid(2, 19)
const jihResources = [
  ...courts(1, 6, SQUASH, { surface: 'wood' }),
  ...courts(7, 4, BADMINTON, {}),
  ...courts(11, 2, uuid(1, 3), { surface: 'artificial_grass' }),
  ...courts(13, 2, TENIS, { surface: 'clay', indoor: false, floodlights: true }),
  court(15, 'Kurt 3', [TENIS], { surface: 'carpet' }),
  court(16, 'Kurt 4', [TENIS], { surface: 'concrete' }),
  ...courts(17, 2, uuid(1, 5), { surface: 'sand', indoor: false, season: { startMmdd: 501, endMmdd: 930 } }),
  court(19, 'Kurt 5', [TENIS, NOHEJBAL], { surface: 'concrete', indoor: false }),
]

const addOn = (n: number, activityId: string, name: string, priceMinor: number): AddOnDto => ({
  id: uuid(3, n),
  activityId,
  name,
  priceMinor,
  unit: 'per_booking',
  onlineEnabled: true,
  vatRateBp: null,
  archivedAt: null,
})
const jihAddOns = [
  addOn(1, SQUASH, 'Zapůjčení rakety', 5000),
  addOn(2, SQUASH, 'Míče', 3000),
  addOn(3, TENIS, 'Košík míčů', 4000),
]

const page = <T>(data: T[]) => ({ data, pageSize: 200, pageNumber: 0, pageCount: 1, total: data.length })
const NOW = '2026-10-30T10:00:00.000Z'

type StoreSeed = { activities?: ActivityRow[]; resources?: ResourceDto[]; addOns?: AddOnDto[] }

// The api's catalogue as one mutable record: the handlers read and write it as the real routes do the database,
// derive each activity's court count, surfaces and shared season, and keep every request body for assertions.
export const catalogueStore = ({
  activities = jihActivities,
  resources = jihResources,
  addOns = jihAddOns,
}: StoreSeed = {}) => {
  const db = {
    activities: activities.map((row) => ({ ...row })),
    resources: resources.map((row) => ({ ...row })),
    addOns: addOns.map((row) => ({ ...row })),
  }
  const requests: { method: string; url: string; body: unknown }[] = []
  // A test answers the next write with an api error (`fail.next = { status, code }`), or fails list reads.
  const fail: { next?: { status: number; code: ErrorCode; details?: string[] }; activityReads: number } = {
    activityReads: 0,
  }

  const toDto = (row: ActivityRow): ActivityDto => {
    const served = db.resources.filter((r) => r.archivedAt === null && r.activityIds.includes(row.id))
    const seasons = new Set(
      served.map((r) => (r.season ? `${String(r.season.startMmdd)}-${String(r.season.endMmdd)}` : '')),
    )
    const [first] = served
    return {
      ...row,
      resourceCount: served.length,
      surfaces: SURFACE_ORDER.filter((surface) => served.some((r) => r.surface === surface)),
      season: first?.season && seasons.size === 1 ? first.season : null,
    }
  }
  const record = async (request: Request) => {
    const body: unknown = request.method === 'GET' ? null : await request.json().catch(() => null)
    requests.push({ method: request.method, url: new URL(request.url).pathname, body })
    return body
  }
  const write = async (request: Request, apply: (body: unknown) => object | undefined, status = 200) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = await record(request)
    if (fail.next) {
      const { status: failStatus, code, details } = fail.next
      fail.next = undefined
      return failure(failStatus, code, details)
    }
    const result = apply(body)
    return result === undefined ? failure(404, 'NOT_FOUND') : HttpResponse.json(result, { status })
  }
  const includeArchived = (request: Request) => new URL(request.url).searchParams.get('includeArchived') === 'true'
  const activityById = (id: unknown) => db.activities.find((row) => row.id === id)
  const toggle = <R extends { archivedAt: string | null }>(row: R | undefined, archived: boolean) => {
    if (row) row.archivedAt = archived ? NOW : null
    return row
  }

  const handlers = [
    http.get(ACTIVITIES_URL, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      if (fail.activityReads > 0) {
        fail.activityReads -= 1
        return failure(500, 'INTERNAL')
      }
      const rows = db.activities.filter((row) => includeArchived(request) || row.archivedAt === null)
      return HttpResponse.json<ActivityPage>(page(rows.map(toDto)))
    }),
    http.post(ACTIVITIES_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const {
            name,
            slotMinutes,
            sportPreset = null,
            racket = false,
          } = body as CreateActivityDto & { slotMinutes: 15 | 30 | 60 }
          const row = activity(db.activities.length + 50, name, {
            sportPreset,
            racket,
            slotMinutes,
            minMinutes: slotMinutes,
            maxMinutes: Math.max(slotMinutes, 120),
            offeredMinutes: [60 % slotMinutes === 0 ? 60 : slotMinutes],
          })
          db.activities.push(row)
          return toDto(row)
        },
        201,
      ),
    ),
    http.patch(ACTIVITY_URL, ({ request, params }) =>
      write(request, (body) => {
        const row = activityById(params.activityId)
        if (row) Object.assign(row, body as UpdateActivityDto)
        return row && toDto(row)
      }),
    ),
    http.post(`${ACTIVITY_URL}/archive`, ({ request, params }) =>
      write(request, () => {
        const row = toggle(activityById(params.activityId), true)
        return row && toDto(row)
      }),
    ),
    http.post(`${ACTIVITY_URL}/restore`, ({ request, params }) =>
      write(request, () => {
        const row = toggle(activityById(params.activityId), false)
        return row && toDto(row)
      }),
    ),
    http.get(RESOURCES_URL, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const activityId = new URL(request.url).searchParams.get('activityId')
      const rows = db.resources.filter(
        (row) =>
          (includeArchived(request) || row.archivedAt === null) &&
          (activityId === null || row.activityIds.includes(activityId)),
      )
      return HttpResponse.json<ResourcePage>(page(rows))
    }),
    http.post(RESOURCES_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const row = { ...court(db.resources.length + 50, '', []), ...(body as CreateResourceDto) }
          db.resources.push(row)
          return row
        },
        201,
      ),
    ),
    http.patch(RESOURCE_URL, ({ request, params }) =>
      write(request, (body) => {
        const row = db.resources.find((r) => r.id === params.resourceId)
        if (row) Object.assign(row, body as Partial<ResourceDto>)
        return row
      }),
    ),
    http.post(`${RESOURCE_URL}/archive`, ({ request, params }) =>
      write(request, () =>
        toggle(
          db.resources.find((r) => r.id === params.resourceId),
          true,
        ),
      ),
    ),
    http.post(`${RESOURCE_URL}/restore`, ({ request, params }) =>
      write(request, () =>
        toggle(
          db.resources.find((r) => r.id === params.resourceId),
          false,
        ),
      ),
    ),
    http.get(ADD_ONS_URL, ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const rows = db.addOns.filter(
        (row) => row.activityId === params.activityId && (includeArchived(request) || row.archivedAt === null),
      )
      return HttpResponse.json<AddOnPage>(page(rows))
    }),
    http.post(ADD_ONS_URL, ({ request, params }) =>
      write(
        request,
        (body) => {
          const row = { ...addOn(db.addOns.length + 50, String(params.activityId), '', 0), ...(body as UpdateAddOnDto) }
          db.addOns.push(row)
          return row
        },
        201,
      ),
    ),
    http.patch(ADD_ON_URL, ({ request, params }) =>
      write(request, (body) => {
        const row = db.addOns.find((a) => a.id === params.addOnId)
        if (row) Object.assign(row, body as UpdateAddOnDto)
        return row
      }),
    ),
    http.post(`${ADD_ON_URL}/archive`, ({ request, params }) =>
      write(request, () =>
        toggle(
          db.addOns.find((a) => a.id === params.addOnId),
          true,
        ),
      ),
    ),
    http.post(`${ADD_ON_URL}/restore`, ({ request, params }) =>
      write(request, () =>
        toggle(
          db.addOns.find((a) => a.id === params.addOnId),
          false,
        ),
      ),
    ),
  ]

  const writes = (method: string, url: string) =>
    requests.filter((request) => request.method === method && request.url === url).map((request) => request.body)
  return { db, handlers, requests, writes, fail }
}

export const archivedFlorbal = activity(7, 'Florbal', { sportPreset: 'floorball', archivedAt: NOW })
export const sauna = activity(8, 'Sauna', { sportPreset: 'sauna', bookable: false })
export const uuidOf = uuid
