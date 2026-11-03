import { http, HttpResponse } from 'msw'

import { getReceptionBookingsSummaryResponseMock } from 'src/api/endpoints/reception-bookings/reception-bookings.faker'

import { isAuthorized, unauthorized } from './respond'

import type {
  BookingHoverDto,
  CalendarBookingDto,
  ReceptionActivityDto,
  ReceptionDayDto,
  ReceptionWeekDto,
} from 'src/api/model'

const API = 'http://localhost/api/reception'
const HALF_HOUR = 30
const HOUR = 60
const OPEN = 420
const CLOSE = 1320

export const TODAY = '2026-10-30'
export const SQUASH_ID = '5a000000-0000-4000-8000-0000000000a1'
export const court = (n: number) => `5b000000-0000-4000-8000-0000000000a${String(n)}`

const courtDto = (n: number) => ({
  id: court(n),
  name: `Kurt ${String(n)}`,
  surface: null,
  surfaceName: null,
  indoor: true,
  floodlights: false,
})

export const squash: ReceptionActivityDto = {
  id: SQUASH_ID,
  name: 'Squash',
  sportPreset: 'squash',
  archived: false,
  slotMinutes: HALF_HOUR,
  minMinutes: HALF_HOUR,
  maxMinutes: 120,
  deskMinutes: [30, 60, 90, 120],
  resources: [courtDto(1), courtDto(2), courtDto(3)],
}

// "16:30" of a day as the api writes it (CET after the October change).
const instant = (date: string, minute: number) =>
  `${date}T${String(Math.floor(minute / HOUR)).padStart(2, '0')}:${String(minute % HOUR).padStart(2, '0')}:00.000+01:00`

const grid = (date: string, slot = HALF_HOUR) =>
  Array.from({ length: (CLOSE - OPEN) / slot }, (_, index) => ({
    minute: OPEN + index * slot,
    startsAt: instant(date, OPEN + index * slot),
  }))

export const block = (
  name: string,
  n: number,
  startMinute: number,
  endMinute: number,
  extra: Partial<CalendarBookingDto> = {},
): CalendarBookingDto => ({
  id: `5d000000-0000-4000-8000-${String(n).padStart(4, '0')}${String(startMinute).padStart(8, '0')}`,
  version: 0,
  resourceId: court(n),
  activityId: SQUASH_ID,
  activityName: null,
  startMinute,
  endMinute,
  status: 'confirmed_paid',
  source: 'online',
  origin: 'native',
  customerName: name,
  attention: null,
  checkedIn: false,
  holdExpiresAt: null,
  benefitMark: null,
  payment: { state: 'paid', outstandingMinor: 0 },
  ...extra,
})

const unpaid = {
  status: 'confirmed_unpaid',
  attention: 'unpaid',
  payment: { state: 'unpaid', outstandingMinor: 55500 },
} as const

// The Squash day at 15:40: a checked-in morning, a no-show, a paid and an unpaid booking still to come, a held hold,
// and a booking under the closure of Kurt 3 (14:00–16:00).
export const seededBlocks = () => [
  block('David Fiala', 1, 780, 840, { status: 'checked_in', checkedIn: true }),
  block('Martin Král', 2, 480, 540, { status: 'no_show', attention: 'no_show' }),
  block('Tomáš Dvořák', 1, 960, 1020),
  block('Ondřej Beneš', 2, 990, 1080, unpaid),
  block('Karel Svoboda', 3, 1080, 1140, { status: 'held', holdExpiresAt: '2026-10-30T16:52:00.000Z' }),
  block('Aleš Bartoš', 3, 900, 960, { attention: 'closure' }),
]

export const dayOf = (extra: Partial<ReceptionDayDto> = {}): ReceptionDayDto => ({
  activityId: SQUASH_ID,
  date: TODAY,
  state: 'open',
  slotMinutes: HALF_HOUR,
  span: { startMinute: OPEN, endMinute: CLOSE },
  nowMinute: 940,
  serverNow: '2026-10-30T14:40:00.000Z',
  stamp: 'stamp-1',
  grid: grid(extra.date ?? TODAY),
  resources: [1, 2, 3].map((n) => ({
    ...courtDto(n),
    open: [{ startMinute: OPEN, endMinute: CLOSE }],
    closures:
      n === 3
        ? [{ closureId: 'c1', startMinute: 840, endMinute: 960, reasonKind: 'repair', reason: 'Údržba kurtu' }]
        : [],
    bookable:
      n === 3
        ? [
            { startMinute: OPEN, endMinute: 840 },
            { startMinute: 960, endMinute: CLOSE },
          ]
        : [{ startMinute: OPEN, endMinute: CLOSE }],
  })),
  bookings: seededBlocks(),
  ...extra,
})

// A closed day: no open range anywhere, no span unless bookings are still on it.
export const closedDay = (date: string, bookings: CalendarBookingDto[] = []): ReceptionDayDto => ({
  ...dayOf({ date }),
  state: 'closed',
  span: bookings.length > 0 ? { startMinute: 960, endMinute: 1080 } : null,
  nowMinute: null,
  grid: [],
  resources: dayOf().resources.map((resource) => ({ ...resource, open: [], closures: [], bookable: [] })),
  bookings,
})

// The week of Kurt 1 from Monday 26 October: Friday is today, Sunday closed all day.
export const weekOf = (bookings: ReceptionWeekDto['bookings']): ReceptionWeekDto => ({
  activityId: SQUASH_ID,
  slotMinutes: HOUR,
  span: { startMinute: OPEN, endMinute: CLOSE },
  nowMinute: 940,
  serverNow: '2026-10-30T14:40:00.000Z',
  stamp: 'week-1',
  resource: courtDto(1),
  weekStart: '2026-10-26',
  todayDate: TODAY,
  days: [
    ...['26', '27', '28', '29', '30', '31'].map((day) => ({
      date: `2026-10-${day}`,
      state: 'open' as const,
      open: [{ startMinute: OPEN, endMinute: CLOSE }],
      closures: [],
      bookable: [{ startMinute: OPEN, endMinute: CLOSE }],
      grid: grid(`2026-10-${day}`, HOUR),
    })),
    { date: '2026-11-01', state: 'closed' as const, open: [], closures: [], bookable: [], grid: [] },
  ],
  bookings,
})

export const hoverSummary = (extra: Partial<BookingHoverDto> = {}): BookingHoverDto =>
  getReceptionBookingsSummaryResponseMock({
    customer: { id: 'c1', name: 'Tomáš Dvořák', phoneE164: '+420732410998', hasAccount: true },
    groups: [{ name: 'Studenti', joinRule: 'desk_verified', validUntil: '2026-12-31' }],
    booking: { date: TODAY, startMinute: 960, endMinute: 1020, resourceName: 'Kurt 1', activityName: 'Squash' },
    status: 'confirmed_paid',
    holdExpiresAt: null,
    payment: {
      state: 'paid',
      totalMinor: 37000,
      settledMinor: 37000,
      paidMinor: 37000,
      outstandingMinor: 0,
      payLater: false,
    },
    benefit: null,
    debtMinor: 15000,
    standing: null,
    notes: [
      { text: 'Platí vždy hotově', authorName: 'Petra K.', createdAt: '2026-10-20T10:00:00.000Z' },
      { text: 'Preferuje kurt 6', authorName: null, createdAt: '2026-10-10T10:00:00.000Z' },
    ],
    noteCount: 5,
    ...extra,
  })

type CalendarScenario = {
  activities?: () => ReceptionActivityDto[]
  day?: (date: string) => ReceptionDayDto | Response
  stamp?: () => string | Response
  week?: () => ReceptionWeekDto
  weekStamp?: () => string
  summary?: () => BookingHoverDto
  onSummary?: () => void
}

const authorized =
  (handler: (request: Request) => unknown) =>
  ({ request }: { request: Request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = handler(request)
    return body instanceof Response ? body : HttpResponse.json(body as object)
  }

// The calendar's reads; each test states the day, the stamp and the week it needs.
export const calendarHandlers = ({
  activities = () => [squash],
  day = () => dayOf(),
  stamp = () => 'stamp-1',
  week = () => weekOf([]),
  weekStamp = () => 'week-1',
  summary = () => hoverSummary(),
  onSummary,
}: CalendarScenario = {}) => [
  http.get(`${API}/calendar/activities`, authorized(activities)),
  http.get(
    `${API}/calendar/day`,
    authorized((request) => day(new URL(request.url).searchParams.get('date') ?? TODAY)),
  ),
  http.get(
    `${API}/calendar/day/stamp`,
    authorized(() => {
      const value = stamp()
      return value instanceof Response ? value : { stamp: value }
    }),
  ),
  http.get(`${API}/calendar/week`, authorized(week)),
  http.get(
    `${API}/calendar/week/stamp`,
    authorized(() => ({ stamp: weekStamp() })),
  ),
  http.get(
    `${API}/bookings/:bookingId/summary`,
    authorized(() => {
      onSummary?.()
      return summary()
    }),
  ),
]
