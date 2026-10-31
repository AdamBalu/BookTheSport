import { http, HttpResponse } from 'msw'

import { isAuthorized, unauthorized } from './respond'

import type { ArrivalDto, ArrivalsDto, CheckInDto, CheckInViewDto } from 'src/api/model'

const API = 'http://localhost/api/reception'

export const BOOKING_ID = 'bec10000-0000-4000-8000-000000000001'
export const SIBLING_ID = 'bec10000-0000-4000-8000-000000000002'
const CUSTOMER_ID = 'c0000000-0000-4000-8000-0000000000a1'
export const GROUP_ID = '9c1c0000-0000-4000-8000-000000010001'
export const QR = 'abcdefghijklmnopqrstuvwxyz0123456789-_ABCDE'
export const OTHER_QR = 'ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210-_abcde'
const SERVER_NOW = '2026-10-31T16:50:00.000Z'

// Jana Nováková's Badminton hour on Kurt 1 at 18:00 Prague time, today, as the lookup answers it (K1).
export const checkInView = (extra: Partial<CheckInViewDto> = {}): CheckInViewDto => ({
  bookingId: BOOKING_ID,
  version: 4,
  status: 'confirmed_paid',
  passUse: null,
  via: 'qr',
  mode: 'when_needed',
  customer: { id: CUSTOMER_ID, name: 'Jana Nováková', hasAccount: true },
  booking: {
    activityName: 'Badminton',
    resourceName: 'Kurt 1',
    date: '2026-10-31',
    startMinute: 1080,
    endMinute: 1140,
    minutes: 60,
    startsAt: '2026-10-31T17:00:00.000Z',
    endsAt: '2026-10-31T18:00:00.000Z',
  },
  participants: [{ firstName: 'Jana', lastName: 'Nováková' }],
  needsCheckIn: false,
  state: { allowed: true, reason: null, opensAt: null },
  reasons: [],
  confirmations: [],
  benefitCards: [],
  checkedIn: null,
  undo: { allowed: false, reason: 'not_checked_in' },
  siblings: [],
  serverNow: SERVER_NOW,
  ...extra,
})

export const checkedInView = (extra: Partial<CheckInViewDto> = {}): CheckInViewDto =>
  checkInView({
    version: 5,
    status: 'checked_in',
    state: { allowed: false, reason: 'already_checked_in', opensAt: null },
    checkedIn: { at: '2026-10-31T17:02:00.000Z', method: 'desk_scan', byName: 'Petra Kovářová' },
    undo: { allowed: true, reason: null },
    ...extra,
  })

export const arrival = (extra: Partial<ArrivalDto> = {}): ArrivalDto => ({
  bookingId: BOOKING_ID,
  orderId: '5ec10000-0000-4000-8000-000000000001',
  date: '2026-10-31',
  startMinute: 1080,
  endMinute: 1140,
  startsAt: '2026-10-31T17:00:00.000Z',
  resourceName: 'Kurt 1',
  activityName: 'Badminton',
  customerName: 'Jana Nováková',
  status: 'confirmed_paid',
  payment: { state: 'paid', outstandingMinor: 0 },
  benefit: null,
  needsCheckIn: false,
  checkedIn: false,
  ...extra,
})

const arrivalsOf = (items: ArrivalDto[], mode: ArrivalsDto['mode'] = 'when_needed'): ArrivalsDto => ({
  mode,
  serverNow: SERVER_NOW,
  items,
})

export const noArrivals = http.get(`${API}/check-ins/arrivals`, () => HttpResponse.json(arrivalsOf([])))

export const arrivalsHandler = (items: () => ArrivalDto[], mode?: ArrivalsDto['mode']) =>
  http.get(`${API}/check-ins/arrivals`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(arrivalsOf(items(), mode)) : unauthorized(),
  )

export type LookupBody = { qr?: string; bookingId?: string }

export const lookupHandler = (
  answer: (body: LookupBody) => CheckInViewDto | Response | Promise<Response>,
  seen: LookupBody[] = [],
) =>
  http.post(`${API}/check-ins/lookup`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as LookupBody
    seen.push(body)
    const result = await answer(body)
    return result instanceof Response ? result : HttpResponse.json(result)
  })

export const checkInHandler = (answer: (body: CheckInDto) => CheckInViewDto | Response, seen: CheckInDto[] = []) =>
  http.post(`${API}/bookings/:bookingId/check-in`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as CheckInDto
    seen.push(body)
    const result = answer(body)
    return result instanceof Response ? result : HttpResponse.json(result)
  })

export const undoHandler = (answer: () => CheckInViewDto | Response) =>
  http.post(`${API}/bookings/:bookingId/check-in/undo`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const result = answer()
    return result instanceof Response ? result : HttpResponse.json(result)
  })
