import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  BookingActivityDto,
  BookingBenefitOfferDto,
  BookingDayDto,
  BookingDaysDto,
  BookingPriceAnswerDto,
  BookingSlotsDto,
  DayMeDto,
  DayResourceDto,
  ErrorCode,
  SlotChipDto,
  UnpricedQuoteDto,
  WatchDto,
} from 'src/api/model'

const API = 'http://localhost/api'
export const BOOKING_URLS = {
  activities: `${API}/booking/activities`,
  days: `${API}/booking/days`,
  day: `${API}/booking/day`,
  slots: `${API}/booking/slots`,
  price: `${API}/booking/price`,
  hold: `${API}/bookings`,
  watches: `${API}/booking/watches`,
  profile: `${API}/me/profile`,
}

// Mirrors the api seed at jih (design §10): Squash with six courts, D+1 evening taken but Kurt 6 at 18:30.
export const SQUASH_ID = 'ca7a0000-0000-4000-8000-000000010001'
export const BADMINTON_ID = 'ca7a0000-0000-4000-8000-000000010002'
export const KURT = (n: number) => `b1000000-0000-4000-8000-00000000000${String(n)}`

export const squash: BookingActivityDto = {
  id: SQUASH_ID,
  name: 'Squash',
  sportPreset: 'squash',
  slotMinutes: 30,
  offeredMinutes: [30, 60, 90, 120],
  defaultMinutes: 60,
  defaultPickMode: 'calendar',
  calendarModeEnabled: true,
  timeSlotsModeEnabled: true,
  horizonDays: 14,
  resourceCount: 6,
  surfaces: ['wood'],
  today: { state: 'free', freeCount: 2 },
}

export const badminton: BookingActivityDto = {
  ...squash,
  id: BADMINTON_ID,
  name: 'Badminton',
  sportPreset: 'badminton',
  resourceCount: 2,
  surfaces: [],
  today: { state: 'sold_out', freeCount: 0 },
}

const SPAN = { startMinute: 15 * 60, endMinute: 22 * 60 }
const EVENING_PRICE = 20000

// Courts 1–6; `free` lists each court's free 30-minute starts (minutes of the day), everything else is booked.
const resource = (n: number, free: number[], date: string): DayResourceDto => ({
  id: KURT(n),
  name: `Kurt ${String(n)}`,
  surface: 'wood',
  surfaceName: null,
  indoor: true,
  floodlights: false,
  runs: [
    ...free.map((minute) => ({ kind: 'free' as const, startMinute: minute, endMinute: minute + 30 })),
    ...(free.length === 0 ? [{ kind: 'booked' as const, ...SPAN }] : []),
  ],
  freeSlots: free.map((minute) => ({
    startMinute: minute,
    startsAt: `${date}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00.000+01:00`,
    priceMinor: EVENING_PRICE,
  })),
})

export type DayScenario = {
  free?: Record<number, number[]>
  state?: BookingDayDto['state']
  me?: DayMeDto | null
  courtLimit?: number
  nowMinute?: number | null
}

export const dayOf = (
  date: string,
  { free = { 6: [1110] }, state = 'free', me = null, courtLimit = 4, nowMinute = null }: DayScenario = {},
): BookingDayDto => ({
  activityId: SQUASH_ID,
  date,
  state,
  slotMinutes: 30,
  span: SPAN,
  nowMinute,
  resources: [1, 2, 3, 4, 5, 6].map((n) => resource(n, free[n] ?? [], date)),
  alternatives:
    state === 'sold_out'
      ? {
          nearest: [
            {
              date,
              startMinute: 1260,
              startsAt: `${date}T21:00:00.000+01:00`,
              minutes: 60,
              resourceId: KURT(1),
              resourceName: 'Kurt 1',
              priceMinor: 37000,
            },
          ],
          otherActivities: [
            { activityId: BADMINTON_ID, name: 'Badminton', freeCount: 4, firstStartMinutes: [1020, 1110] },
          ],
        }
      : null,
  me,
  courtLimit,
})

export const slotsOf = (date: string, minutes: number, chips: Partial<SlotChipDto>[], courtLimit = 4) =>
  ({
    activityId: SQUASH_ID,
    date,
    minutes,
    state: 'free',
    columns: 4,
    rows: [
      {
        chips: chips.map((chip, index) => ({
          startMinute: 1080 + index * 30,
          endMinute: 1080 + index * 30 + minutes,
          state: 'free',
          startsAt: `${date}T18:00:00.000+01:00`,
          resourceIds: [],
          ...chip,
        })),
      },
    ],
    resources: [1, 2, 3].map((n) => ({
      id: KURT(n),
      name: `Kurt ${String(n)}`,
      surface: 'wood',
      surfaceName: null,
      indoor: true,
    })),
    alternatives: null,
    me: null,
    courtLimit,
  }) as BookingSlotsDto

const daysOf = (from: string, state: BookingDaysDto['days'][number]['state'] = 'free'): BookingDaysDto => ({
  activityId: SQUASH_ID,
  minutes: 30,
  days: Array.from({ length: 7 }, (_, index) => {
    const [y = 0, m = 1, d = 1] = from.split('-').map(Number)
    const date = new Date(Date.UTC(y, m - 1, d + index)).toISOString().slice(0, 10)
    return { date, state, freeCount: state === 'free' ? 3 : 0 }
  }),
})

// The picker's reads answer for any date asked; `day`/`slots` build the scenario for it.
export const bookingHandlers = ({
  activities = [squash, badminton],
  day = (date: string) => dayOf(date),
  slots = (date: string, minutes: number) => slotsOf(date, minutes, []),
  weeks = [],
}: {
  activities?: BookingActivityDto[]
  day?: (date: string) => BookingDayDto
  slots?: (date: string, minutes: number) => BookingSlotsDto
  weeks?: string[]
} = {}) => [
  http.get(BOOKING_URLS.activities, () => HttpResponse.json(activities)),
  http.get(BOOKING_URLS.days, ({ request }) => {
    const from = new URL(request.url).searchParams.get('from') ?? ''
    weeks.push(from)
    return HttpResponse.json(daysOf(from))
  }),
  http.get(BOOKING_URLS.day, ({ request }) =>
    HttpResponse.json(day(new URL(request.url).searchParams.get('date') ?? '')),
  ),
  http.get(BOOKING_URLS.slots, ({ request }) => {
    const params = new URL(request.url).searchParams
    return HttpResponse.json(slots(params.get('date') ?? '', Number(params.get('minutes'))))
  }),
]

const COURT_PRICE = 20000

export const BENEFIT_OFFER: BookingBenefitOfferDto = {
  providerId: 'c0000000-0000-4000-8000-000000000001',
  providerName: 'MultiSport',
  minutesPerCard: 30,
  maxCards: 2,
}

// POST /booking/price: each court at 200 Kč; `checkout` only for a signed-in caller (pay later unless `prepay`).
export const priceHandler = (
  seen: unknown[] = [],
  {
    prepay = false,
    offers = [],
    unpriced,
  }: { prepay?: boolean; offers?: BookingBenefitOfferDto[]; unpriced?: UnpricedQuoteDto } = {},
) =>
  http.post(BOOKING_URLS.price, async ({ request }) => {
    const body = (await request.json()) as { resourceId?: string; courts?: { resourceId: string }[] }
    seen.push(body)
    if (unpriced) return HttpResponse.json<BookingPriceAnswerDto | UnpricedQuoteDto>(unpriced)
    const courts = body.courts?.length ?? 1
    const signedIn = isAuthorized(request)
    const answer: BookingPriceAnswerDto = {
      priced: true,
      currency: 'CZK',
      totalMinor: courts * COURT_PRICE,
      lines: [],
      vat: [],
      fingerprint: 'a'.repeat(64),
      courts: [],
      benefit: null,
      pass: null,
      voucher: null,
      discount: null,
      remainderMinor: courts * COURT_PRICE,
      checkout: signedIn
        ? {
            remainderMethods: prepay ? [] : ['pay_later'],
            payLaterReason: prepay ? null : 'group',
            benefitOffers: offers,
            passOffers: [],
            voucherAccepted: false,
            credit: null,
          }
        : null,
    }
    return HttpResponse.json<BookingPriceAnswerDto | UnpricedQuoteDto>(answer)
  })

export const holdHandler = (seen: unknown[], refusal?: [ErrorCode, string[]]) =>
  http.post(BOOKING_URLS.hold, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen.push(await request.json())
    if (refusal) return failure(409, refusal[0], refusal[1])
    return HttpResponse.json({ orderId: 'e0000000-0000-4000-8000-000000000001' }, { status: 201 })
  })

export const watchHandler = (seen: unknown[], refusal?: ErrorCode) =>
  http.put(BOOKING_URLS.watches, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as Omit<WatchDto, 'id' | 'notifiedAt'>
    seen.push(body)
    if (refusal) return failure(409, refusal)
    return HttpResponse.json({ id: 'f0000000-0000-4000-8000-000000000001', notifiedAt: null, ...body })
  })

export const noActivities = http.get(BOOKING_URLS.activities, () => HttpResponse.json([]))

export const releaseHandler = (released: string[]) =>
  http.delete(`${BOOKING_URLS.hold}/orders/:orderId/hold`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    released.push(String(params.orderId))
    return new HttpResponse(null, { status: 204 })
  })

export const watchStopHandler = (stopped: string[]) =>
  http.delete(`${BOOKING_URLS.watches}/:watchId`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    stopped.push(String(params.watchId))
    return new HttpResponse(null, { status: 204 })
  })
