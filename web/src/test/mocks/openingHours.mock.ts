import { http, HttpResponse } from 'msw'

import { addDays } from 'src/utils/localTime'

import { uuidOf as id } from './catalogue.mock'
import { failure, isAuthorized, unauthorized } from './respond'

import type {
  ErrorCode,
  OpeningDayDto,
  OpeningExceptionDto,
  OpeningExceptionPage,
  OpeningScheduleDto,
  OpeningSchedulesDto,
  ResourceClosureDto,
  ResourceClosurePage,
  SaveOpeningExceptionDto,
  SaveOpeningScheduleDto,
  SaveResourceClosureDto,
} from 'src/api/model'

const HOURS_URL = 'http://localhost/api/opening-hours'
const SCHEDULES_URL = `${HOURS_URL}/schedules`
const EXCEPTIONS_URL = `${HOURS_URL}/exceptions`
const CLOSURES_URL = 'http://localhost/api/resource-closures'

// The day the suites freeze the clock on (Friday 30. 10. 2026 in Prague): later versions are upcoming.
const HOURS_TODAY = '2026-10-30'

const week = (weekday: number, weekend: number): OpeningDayDto[] =>
  [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    weekday: day,
    ranges: [{ opensMinute: day < 6 ? weekday : weekend, closesMinute: 1320 }],
  }))

// Mirrors the api seed for jih (prisma/seed/catalogue.seed.ts): Po–Pá 7–22, So–Ne 8–22 since 1. 1. 2026.
export const centreSchedule: OpeningScheduleDto = {
  id: id(5, 1),
  resourceId: null,
  validFrom: '2026-01-01',
  usesCentreHours: false,
  days: week(420, 480),
}

const exception = (n: number, fields: Omit<OpeningExceptionDto, 'id' | 'resourceId'>): OpeningExceptionDto => ({
  id: id(6, n),
  resourceId: null,
  ...fields,
})
const holidayHours = { opensMinute: 480, closesMinute: 1200 }
const jihExceptions = [
  exception(1, {
    kind: 'public_holiday',
    dateFrom: '2026-11-17',
    dateTo: '2026-11-17',
    range: holidayHours,
    reason: 'Státní svátek',
  }),
  exception(2, {
    kind: 'public_holiday',
    dateFrom: '2026-12-24',
    dateTo: '2026-12-26',
    range: holidayHours,
    reason: 'Vánoce',
  }),
  exception(3, {
    kind: 'public_holiday',
    dateFrom: '2027-01-01',
    dateTo: '2027-01-01',
    range: null,
    reason: 'Nový rok',
  }),
]

// The seeded closure: Squash Kurt 4 next Wednesday 15:00–18:00 (the catalogue mock's court 4).
const jihClosure: ResourceClosureDto = {
  id: id(7, 1),
  resourceId: id(2, 4),
  startsAt: '2026-11-04T14:00:00.000Z',
  endsAt: '2026-11-04T17:00:00.000Z',
  startsOn: '2026-11-04',
  startsAtMinute: 900,
  endsOn: '2026-11-04',
  endsAtMinute: 1080,
  reasonKind: 'repair',
  reason: 'Oprava podlahy',
  affectedBookingCount: 0,
}

const page = <T>(data: T[]) => ({ data, pageSize: 200, pageNumber: 0, pageCount: 1, total: data.length })

type HoursSeed = {
  schedules?: OpeningScheduleDto[]
  exceptions?: OpeningExceptionDto[]
  closures?: ResourceClosureDto[]
}

// The api's hours as one mutable record: the handlers answer as the real routes do (versions split into current and
// upcoming around HOURS_TODAY, a 24:00 end read back as the next day's 0:00) and keep every request for assertions.
export const hoursStore = ({
  schedules = [centreSchedule],
  exceptions = jihExceptions,
  closures = [jihClosure],
}: HoursSeed = {}) => {
  const db = {
    schedules: schedules.map((row) => ({ ...row })),
    exceptions: exceptions.map((row) => ({ ...row })),
    closures: closures.map((row) => ({ ...row })),
  }
  const requests: { method: string; url: string; body: unknown; authorization: string | null }[] = []
  // A test answers the next write with an api error (`fail.next = { status, code }`) or sets the impact count.
  const fail: { next?: { status: number; code: ErrorCode } } = {}
  const impact = { count: 0, asked: [] as URLSearchParams[] }
  // Lists a test makes fail with a 500 (`failing.add('exceptions')`).
  const failing = new Set<'schedules' | 'exceptions' | 'closures'>()
  const read = (request: Request, list: 'schedules' | 'exceptions' | 'closures') => {
    if (failing.has(list)) return failure(500, 'INTERNAL')
    return isAuthorized(request) ? null : unauthorized()
  }
  let created = 0

  const schedulesOf = (resourceId: string | null): OpeningSchedulesDto => {
    const versions = db.schedules
      .filter((row) => row.resourceId === resourceId)
      .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    const past = versions.filter((row) => row.validFrom <= HOURS_TODAY)
    return { resourceId, current: past.at(-1) ?? null, upcoming: versions.filter((row) => row.validFrom > HOURS_TODAY) }
  }
  const write = async (request: Request, apply: (body: unknown) => unknown, status = 200) => {
    if (!isAuthorized(request)) return unauthorized()
    const body: unknown = await request.json().catch(() => null)
    const authorization = request.headers.get('Authorization')
    requests.push({ method: request.method, url: new URL(request.url).pathname, body, authorization })
    if (fail.next) {
      const { status: failStatus, code } = fail.next
      fail.next = undefined
      return failure(failStatus, code)
    }
    const result = apply(body)
    if (result === undefined) return failure(404, 'NOT_FOUND')
    return result === null ? new HttpResponse(null, { status: 204 }) : HttpResponse.json(result, { status })
  }
  const nextId = (kind: number) => {
    created += 1
    return id(kind, 100 + created)
  }
  const remove = (rows: { id: string }[], rowId: unknown) => {
    const index = rows.findIndex((row) => row.id === rowId)
    if (index < 0) return undefined
    rows.splice(index, 1)
    return null
  }
  const toClosure = (closureId: string, body: SaveResourceClosureDto): ResourceClosureDto => {
    const nextDay = body.endsAtMinute === 1440
    const endsOn = nextDay ? addDays(body.endsOn, 1) : body.endsOn
    return {
      ...body,
      id: closureId,
      endsOn,
      endsAtMinute: nextDay ? 0 : body.endsAtMinute,
      startsAt: `${body.startsOn}T00:00:00.000Z`,
      endsAt: `${endsOn}T00:00:00.000Z`,
      affectedBookingCount: impact.count,
    }
  }

  const handlers = [
    http.get(SCHEDULES_URL, ({ request }) => {
      const refused = read(request, 'schedules')
      if (refused) return refused
      return HttpResponse.json(schedulesOf(new URL(request.url).searchParams.get('resourceId')))
    }),
    http.put(SCHEDULES_URL, ({ request }) =>
      write(request, (body) => {
        const save = body as SaveOpeningScheduleDto
        const existing = db.schedules.find(
          (row) => row.resourceId === save.resourceId && row.validFrom === save.validFrom,
        )
        if (existing) Object.assign(existing, save)
        else db.schedules.push({ ...save, id: nextId(5) })
        return schedulesOf(save.resourceId)
      }),
    ),
    http.delete(`${SCHEDULES_URL}/:scheduleId`, ({ request, params }) =>
      write(request, () => remove(db.schedules, params.scheduleId)),
    ),
    http.get(EXCEPTIONS_URL, ({ request }) => {
      const refused = read(request, 'exceptions')
      if (refused) return refused
      return HttpResponse.json<OpeningExceptionPage>(page(db.exceptions))
    }),
    http.post(EXCEPTIONS_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const row = { ...(body as SaveOpeningExceptionDto), id: nextId(6) }
          db.exceptions.push(row)
          return row
        },
        201,
      ),
    ),
    http.patch(`${EXCEPTIONS_URL}/:exceptionId`, ({ request, params }) =>
      write(request, (body) => {
        const row = db.exceptions.find((candidate) => candidate.id === params.exceptionId)
        if (row) Object.assign(row, body as SaveOpeningExceptionDto)
        return row
      }),
    ),
    http.delete(`${EXCEPTIONS_URL}/:exceptionId`, ({ request, params }) =>
      write(request, () => remove(db.exceptions, params.exceptionId)),
    ),
    http.get(`${CLOSURES_URL}/impact`, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      impact.asked.push(new URL(request.url).searchParams)
      return HttpResponse.json({ affectedBookingCount: impact.count })
    }),
    http.get(CLOSURES_URL, ({ request }) => {
      const refused = read(request, 'closures')
      if (refused) return refused
      return HttpResponse.json<ResourceClosurePage>(page(db.closures))
    }),
    http.post(CLOSURES_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const row = toClosure(nextId(7), body as SaveResourceClosureDto)
          db.closures.push(row)
          return row
        },
        201,
      ),
    ),
    http.patch(`${CLOSURES_URL}/:closureId`, ({ request, params }) =>
      write(request, (body) => {
        const index = db.closures.findIndex((row) => row.id === params.closureId)
        if (index < 0) return undefined
        const row = toClosure(String(params.closureId), body as SaveResourceClosureDto)
        db.closures[index] = row
        return row
      }),
    ),
    http.delete(`${CLOSURES_URL}/:closureId`, ({ request, params }) =>
      write(request, () => remove(db.closures, params.closureId)),
    ),
  ]

  const writes = (method: string, url: string) =>
    requests.filter((request) => request.method === method && request.url.startsWith(url))
  return { db, handlers, requests, writes, fail, impact, failing }
}
