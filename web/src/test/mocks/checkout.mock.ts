import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  BookingLineDto,
  BookingPriceAnswerDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  ConfirmOrderDto,
  CreateHoldDto,
  ErrorCode,
  HeldOrderDto,
  MyBookingDto,
  MyOrderDto,
} from 'src/api/model'
import type { StartSelection } from 'src/features/checkout/checkout.selection'

const API = 'http://localhost/api'
const PRICE_URL = `${API}/booking/price`
const HOLD_URL = `${API}/bookings`
const ORDER_URL = `${API}/bookings/orders/:orderId`
const MY_ORDER_URL = `${API}/me/orders/:orderId`

// Mirrors the api seed at jih (design §10, §18): Squash Kurt 2 and Kurt 3 on a weekday evening, two online add-ons.
const SQUASH_ID = 'b0000000-0000-4000-8000-000000000001'
export const KURT_2_ID = 'b1000000-0000-4000-8000-000000000002'
export const KURT_3_ID = 'b1000000-0000-4000-8000-000000000003'
export const RACKET_ID = 'b2000000-0000-4000-8000-000000000001'
export const BALLS_ID = 'b2000000-0000-4000-8000-000000000002'
export const ORDER_ID = 'e0000000-0000-4000-8000-000000000001'
export const BOOKING_2_ID = 'e1000000-0000-4000-8000-000000000002'
const BOOKING_3_ID = 'e1000000-0000-4000-8000-000000000003'

const COURT_NAMES: Record<string, string> = { [KURT_2_ID]: 'Kurt 2', [KURT_3_ID]: 'Kurt 3' }
const BOOKING_IDS: Record<string, string> = { [KURT_2_ID]: BOOKING_2_ID, [KURT_3_ID]: BOOKING_3_ID }

export const selection = (resourceIds: string[] = [KURT_2_ID]): StartSelection => ({
  activityId: SQUASH_ID,
  resourceIds,
  startsAt: '2026-11-02T18:00:00.000+01:00',
  minutes: 60,
})

const FINGERPRINT = 'a'.repeat(64)
const UNIT_PRICE: Record<string, number> = { [RACKET_ID]: 5000, [BALLS_ID]: 2000 }

const line = (resourceId: string, change: Partial<BookingLineDto>): BookingLineDto => ({
  kind: 'court_time',
  label: null,
  addOnId: null,
  quantity: 1,
  unitPriceMinor: 0,
  amountMinor: 0,
  vatRateBp: 2100,
  startsAt: null,
  endsAt: null,
  resourceId,
  ...change,
})

// The api's quote for a `courts` request: each court at `courtMinor` plus its add-ons at their seeded prices.
export const quoteOf = (
  request: Pick<BookingPriceRequestDto, 'courts'>,
  { courtMinor = 37000, fingerprint = FINGERPRINT, payLater = true } = {},
): BookingPriceDto => {
  const courts = (request.courts ?? []).map(({ resourceId, addOns }) => {
    const lines = [
      line(resourceId, { unitPriceMinor: courtMinor, amountMinor: courtMinor }),
      ...addOns.map(({ addOnId, quantity }) => {
        const unit = UNIT_PRICE[addOnId] ?? 0
        return line(resourceId, {
          kind: 'add_on',
          addOnId,
          quantity,
          unitPriceMinor: unit,
          amountMinor: unit * quantity,
        })
      }),
    ]
    const totalMinor = lines.reduce((total, entry) => total + entry.amountMinor, 0)
    return { resourceId, totalMinor, fingerprint, lines }
  })
  const orderTotalMinor = courts.reduce((total, court) => total + court.totalMinor, 0)
  return {
    currency: 'CZK',
    totalMinor: orderTotalMinor,
    lines: courts.flatMap((court) => court.lines),
    vat: [],
    fingerprint,
    benefit: null,
    pass: null,
    voucher: null,
    discount: null,
    remainderMinor: orderTotalMinor,
    checkout: {
      remainderMethods: payLater ? ['pay_later'] : [],
      payLaterReason: payLater ? 'group' : null,
      benefitOffers: [],
      passOffers: [],
      voucherAccepted: false,
      credit: null,
    },
    courts,
  }
}

const resource = (resourceId: string) => ({
  id: resourceId,
  name: COURT_NAMES[resourceId] ?? '',
  surface: 'wood' as const,
  surfaceName: null,
  indoor: true,
})

// The order's window as the hold and the confirmation answer it.
const window = {
  date: '2026-11-02',
  startMinute: 1080,
  endMinute: 1140,
  startsAt: '2026-11-02T18:00:00.000+01:00',
  endsAt: '2026-11-02T19:00:00.000+01:00',
  minutes: 60,
} as const

export const heldOrder = (resourceIds: string[] = [KURT_2_ID], change: Partial<HeldOrderDto> = {}): HeldOrderDto => ({
  ...window,
  orderId: ORDER_ID,
  status: 'held',
  activity: { id: SQUASH_ID, name: 'Squash' },
  holdExpiresAt: '2026-10-30T15:15:00.000Z',
  serverNow: '2026-10-30T15:00:00.000Z',
  bookings: resourceIds.map((resourceId) => ({
    ...window,
    activity: { id: SQUASH_ID, name: 'Squash' },
    id: BOOKING_IDS[resourceId] ?? '',
    resource: resource(resourceId),
  })),
  price: quoteOf({ courts: resourceIds.map((resourceId) => ({ resourceId, addOns: [] })) }),
  addOns: [
    { addOnId: RACKET_ID, name: 'Racket hire', unit: 'per_hour', priceMinor: 5000 },
    { addOnId: BALLS_ID, name: 'Balls', unit: 'per_booking', priceMinor: 2000 },
  ],
  termsConsent: null,
  pendingPayment: null,
  ...change,
})

const confirmedBooking = (resourceId: string, amountMinor: number): MyBookingDto => ({
  ...window,
  id: BOOKING_IDS[resourceId] ?? '',
  benefit: null,
  passUse: null,
  voucherMinor: 0,
  creditMinor: 0,
  gatewayMinor: 0,
  orderPayableMinor: amountMinor,
  orderCreditDrawMinor: 0,
  owedMinor: 0,
  status: 'confirmed_unpaid',
  activity: { id: SQUASH_ID, name: 'Squash' },
  resource: resource(resourceId),
  participants: [{ firstName: 'Jana', lastName: 'Nováková' }],
  lines: [line(resourceId, { unitPriceMinor: amountMinor, amountMinor })],
  totalMinor: amountMinor,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: amountMinor },
  fee: null,
  orderId: ORDER_ID,
  siblings: [],
  cancellation: null,
  qrToken: `qr-${resourceId}`,
  emailQueued: true,
})

// What the confirmation answers for the order at `totalMinor`, paid at the desk (split evenly over its courts).
export const confirmedOrder = (totalMinor: number, resourceIds: string[] = [KURT_2_ID]): MyOrderDto => ({
  orderId: ORDER_ID,
  benefit: null,
  bookings: resourceIds.map((resourceId) => confirmedBooking(resourceId, totalMinor / resourceIds.length)),
  totalMinor,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: totalMinor },
  emailQueued: true,
})

/** POST /booking/price records each request and answers `answer(request)` (the quote of the request by default). */
export const priceHandler = (
  requests: BookingPriceRequestDto[] = [],
  answer: (body: BookingPriceRequestDto) => BookingPriceDto | Response = (body) => quoteOf(body),
  held: Promise<void> = Promise.resolve(),
) =>
  http.post(PRICE_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as BookingPriceRequestDto
    requests.push(body)
    await held
    const answered = answer(body)
    return answered instanceof Response
      ? answered
      : HttpResponse.json<BookingPriceAnswerDto>({ priced: true, ...answered })
  })

/** POST /bookings records each hold and answers `order`, or the api's refusal `[code, details]`. */
export const holdHandler = (holds: CreateHoldDto[], order: HeldOrderDto | [ErrorCode, string[]] = heldOrder()) =>
  http.post(HOLD_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    holds.push((await request.json()) as CreateHoldDto)
    return Array.isArray(order) ? failure(409, ...order) : HttpResponse.json(order, { status: 201 })
  })

/** GET /bookings/orders/:id answers `order` (a checkout reload). */
export const orderHandler = (order: HeldOrderDto | Response) =>
  http.get(ORDER_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return order instanceof Response ? order : HttpResponse.json(order)
  })

/** POST /bookings/orders/:id/confirm records each body and answers the next of `answers` (the last one repeats). */
export const confirmHandler = (bodies: ConfirmOrderDto[], answers: (MyOrderDto | Response)[]) =>
  http.post(`${ORDER_URL}/confirm`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    bodies.push((await request.json()) as ConfirmOrderDto)
    const answer = answers[Math.min(bodies.length, answers.length) - 1]
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  })

/** DELETE /bookings/orders/:id/hold records the released order. */
export const releaseHandler = (released: string[]) =>
  http.delete(`${ORDER_URL}/hold`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    released.push(String(params.orderId))
    return new HttpResponse(null, { status: 204 })
  })

/** GET /me/orders/:id answers `order` (the confirmed page on a reload). */
export const myOrderHandler = (order: MyOrderDto | Response) =>
  http.get(MY_ORDER_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return order instanceof Response ? order : HttpResponse.json(order)
  })

/** GET /me/orders/:id/calendar.ics answers a calendar with one event per court. */
export const calendarHandler = (downloads: string[]) =>
  http.get(`${MY_ORDER_URL}/calendar.ics`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    downloads.push(String(params.orderId))
    return new HttpResponse('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', { headers: { 'Content-Type': 'text/calendar' } })
  })
