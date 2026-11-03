import { http, HttpResponse } from 'msw'

import { getDeskBookingsCreateResponseMock } from 'src/api/endpoints/reception-bookings/reception-bookings.faker'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  AddOnPage,
  CalendarBookingDto,
  CreateDeskBookingDto,
  DeskPayLaterDto,
  DeskQuoteDto,
  DeskQuoteRequestDto,
  ErrorCode,
  ReceptionActivityDto,
  ReceptionBookingDto,
  ReceptionDayDto,
} from 'src/api/model'

const API = 'http://localhost/api'

export const SQUASH = '5a000000-0000-4000-8000-000000000001'
export const KURT = (n: number) => `5b000000-0000-4000-8000-00000000000${String(n)}`
const RAKETA = '5c000000-0000-4000-8000-000000000001'
const RUCNIK = '5c000000-0000-4000-8000-000000000002'
export const TOMORROW = '2026-10-31'
const FINGERPRINT = 'a'.repeat(64)

const HALF_HOUR = 30
const OPEN = 420
const CLOSE = 1320
const HOUR = 60

const court = (n: number) => ({
  id: KURT(n),
  name: `Kurt ${String(n)}`,
  surface: null,
  surfaceName: null,
  indoor: true,
  floodlights: false,
})

// Squash at jih: 30-minute slots, desk lengths 30–120, three courts.
const squashActivity: ReceptionActivityDto = {
  id: SQUASH,
  name: 'Squash',
  sportPreset: 'squash',
  archived: false,
  slotMinutes: HALF_HOUR,
  minMinutes: HALF_HOUR,
  maxMinutes: 120,
  deskMinutes: [30, 60, 90, 120],
  resources: [court(1), court(2), court(3)],
}

// "9:00" of the fixture day as the api writes it (CET after the October change).
export const startsAt = (minute: number) => {
  const hours = String(Math.floor(minute / HOUR)).padStart(2, '0')
  const minutes = String(minute % HOUR).padStart(2, '0')
  return `${TOMORROW}T${hours}:${minutes}:00.000+01:00`
}

const booking = (resource: number, startMinute: number, endMinute: number): CalendarBookingDto => ({
  id: `5d000000-0000-4000-8000-0000000${String(resource)}${String(startMinute).padStart(4, '0')}`,
  version: 0,
  resourceId: KURT(resource),
  activityId: SQUASH,
  activityName: null,
  startMinute,
  endMinute,
  status: 'confirmed_paid',
  source: 'online',
  origin: 'native',
  customerName: 'Tomáš Dvořák',
  attention: null,
  checkedIn: false,
  holdExpiresAt: null,
  benefitMark: null,
  payment: { state: 'paid', outstandingMinor: 0 },
})

// Tomorrow's Squash 7:00–22:00: Kurt 2 is booked 10:30–11:30, so from 9:00 at most 90 minutes fit (G-R13); Kurt 1
// is booked 9:00–10:00; Kurt 3 is closed until noon.
const squashDay = (): ReceptionDayDto => ({
  activityId: SQUASH,
  date: TOMORROW,
  state: 'open',
  slotMinutes: HALF_HOUR,
  span: { startMinute: OPEN, endMinute: CLOSE },
  nowMinute: null,
  serverNow: '2026-10-30T10:00:00.000Z',
  stamp: 'stamp',
  grid: Array.from({ length: (CLOSE - OPEN) / HALF_HOUR }, (_, index) => {
    const minute = OPEN + index * HALF_HOUR
    return { minute, startsAt: startsAt(minute) }
  }),
  resources: [1, 2, 3].map((n) => ({
    ...court(n),
    open: [{ startMinute: OPEN, endMinute: CLOSE }],
    closures: [],
    bookable: [{ startMinute: n === 3 ? 720 : OPEN, endMinute: CLOSE }],
  })),
  bookings: [booking(2, 630, 690), booking(1, 540, 600)],
})

const addOnPage = (): AddOnPage => ({
  data: [
    {
      id: RAKETA,
      activityId: SQUASH,
      name: 'Půjčení rakety',
      priceMinor: 5000,
      unit: 'per_booking',
      onlineEnabled: true,
      vatRateBp: null,
      archivedAt: null,
    },
    {
      id: RUCNIK,
      activityId: SQUASH,
      name: 'Ručník',
      priceMinor: 3000,
      unit: 'per_booking',
      onlineEnabled: false,
      vatRateBp: null,
      archivedAt: null,
    },
  ],
  pageSize: 100,
  pageNumber: 0,
  pageCount: 1,
  total: 2,
})

// The desk price per court: 370 Kč an hour, a member's 300 Kč when the profile is given, add-ons by their unit price.
const deskQuote = (body: DeskQuoteRequestDto): DeskQuoteDto => {
  const hourly = body.customerProfileId ? 30000 : 37000
  const courts = (body.courts ?? []).map(({ resourceId, addOns }) => {
    const lines = addOns.map(({ addOnId, quantity }) => {
      const unitPriceMinor = addOnId === RAKETA ? 5000 : 3000
      return {
        kind: 'add_on' as const,
        addOnId,
        name: addOnId === RAKETA ? 'Půjčení rakety' : 'Ručník',
        unit: 'per_booking' as const,
        quantity,
        unitPriceMinor,
        amountMinor: unitPriceMinor * quantity,
        vatRateBp: 2100,
      }
    })
    const totalMinor = (hourly * body.minutes) / HOUR + lines.reduce((sum, line) => sum + line.amountMinor, 0)
    return { resourceId, totalMinor, fingerprint: FINGERPRINT, lines }
  })
  const total = courts.reduce((sum, court) => sum + court.totalMinor, 0)
  return {
    priced: true,
    currency: 'CZK',
    totalMinor: total,
    regularTotalMinor: total,
    appliedGroups: body.customerProfileId ? [{ groupId: 'g2', name: 'Členové' }] : [],
    lines: courts.flatMap((court) => court.lines),
    vat: [],
    slots: [],
    fingerprint: FINGERPRINT,
    quotedAt: '2026-10-30T10:00:00.000Z',
    courts,
  }
}

const courtName = (resourceId: string | undefined) => `Kurt ${resourceId?.at(-1) ?? ''}`

const created = (body: CreateDeskBookingDto, name: string): ReceptionBookingDto => {
  const [first, ...rest] = (body.courts ?? []).map((entry) => entry.resourceId)
  return getDeskBookingsCreateResponseMock({
    id: '5e000000-0000-4000-8000-000000000001',
    version: 0,
    status: 'confirmed_unpaid',
    activity: { id: SQUASH, name: 'Squash' },
    resource: { id: first ?? '', name: courtName(first), surface: null, surfaceName: null, indoor: true },
    date: TOMORROW,
    startMinute: 540,
    endMinute: 540 + body.minutes,
    minutes: body.minutes,
    startsAt: body.startsAt,
    endsAt: body.startsAt,
    customer: {
      id: body.customerProfileId ?? 'c0000000-0000-4000-8000-000000000999',
      name,
      phoneE164: null,
      hasAccount: false,
      creditMinor: 0,
    },
    createdByName: 'Test R.',
    paidInSourceMinor: null,
    payLater: body.payment === 'pay_later',
    lines: [],
    totalMinor: 37000,
    payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 37000 },
    orderId: '5f000000-0000-4000-8000-000000000001',
    siblings: rest.map((id) => ({ id: `${id}-booking`, resourceName: courtName(id) })),
  })
}

type Seen = { quotes: DeskQuoteRequestDto[]; creates: CreateDeskBookingDto[] }

const authorized =
  <T>(handler: (request: Request) => Promise<T> | T) =>
  async ({ request }: { request: Request }) =>
    isAuthorized(request) ? handler(request) : unauthorized()

/** The dialog's reads (activities, the day, add-ons, pay later) and the desk quote, recording every quote body. */
export const newBookingHandlers = (
  seen: Seen,
  { payLater = { allowed: true, reason: 'group', groupName: 'Členové' } }: { payLater?: DeskPayLaterDto } = {},
) => [
  http.get(
    `${API}/reception/calendar/activities`,
    authorized(() => HttpResponse.json([squashActivity])),
  ),
  http.get(
    `${API}/reception/calendar/day`,
    authorized(() => HttpResponse.json(squashDay())),
  ),
  http.get(
    `${API}/catalogue/activities/:activityId/add-ons`,
    authorized(() => HttpResponse.json(addOnPage())),
  ),
  http.get(
    `${API}/reception/bookings/pay-later`,
    authorized((request) =>
      HttpResponse.json<DeskPayLaterDto>(
        new URL(request.url).searchParams.has('customerProfileId')
          ? payLater
          : { allowed: false, reason: null, groupName: null },
      ),
    ),
  ),
  http.post(
    `${API}/pricing/desk-quotes`,
    authorized(async (request) => {
      const body = (await request.json()) as DeskQuoteRequestDto
      seen.quotes.push(body)
      return HttpResponse.json(deskQuote(body))
    }),
  ),
]

/** POST /reception/bookings records the body and answers the booking, or the refusal. */
export const createHandler = (seen: Seen, refusal?: { code: ErrorCode; details?: string[] }) =>
  http.post(
    `${API}/reception/bookings`,
    authorized(async (request) => {
      const body = (await request.json()) as CreateDeskBookingDto
      seen.creates.push(body)
      if (refusal) return failure(409, refusal.code, refusal.details)
      return HttpResponse.json(
        created(body, body.walkIn ? `${body.walkIn.firstName} ${body.walkIn.lastName}` : 'Jana Nováková'),
        {
          status: 201,
        },
      )
    }),
  )
