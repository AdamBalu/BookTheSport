import { http, HttpResponse } from 'msw'

import { isAuthorized, unauthorized } from './respond'

import type { MyBookingDto, MyBookingsScope, MyBookingSummaryDto, MyOrderDto, MyOrderSummaryDto } from 'src/api/model'

const LIST_URL = 'http://localhost/api/me/bookings'
const DETAIL_URL = `${LIST_URL}/:bookingId`
const ORDERS_URL = 'http://localhost/api/me/orders'

// Mirrors the api seed at jih (design §10): test-customer's bookings around Thursday 30 Oct 2026, 9:41 in Prague.
export const NOW = '2026-10-30T08:41:00.000Z'
export const SQUASH_K2_ID = 'b00c0000-0000-4000-8000-000000000001'
export const SQUASH_K3_ID = 'b00c0000-0000-4000-8000-000000000002'
const BADMINTON_ID = 'b00c0000-0000-4000-8000-000000000003'
const ORDER_ID = 'e0000000-0000-4000-8000-000000000009'

const tiers: NonNullable<MyBookingDto['cancellation']>['tiers'] = [
  { beforeStartMinutes: 1440, feeKind: 'percent', feeValue: 2500, current: false },
  { beforeStartMinutes: 720, feeKind: 'percent', feeValue: 5000, current: false },
  { beforeStartMinutes: 360, feeKind: 'percent', feeValue: 7500, current: false },
]

type Preview = NonNullable<MyBookingDto['cancellation']>

// The api's preview for an unpaid booking: the tier at `currentMinutes` (none = free) and its fee.
export const preview = (change: Partial<Preview> & { currentMinutes?: number } = {}): Preview => {
  const { currentMinutes, ...rest } = change
  return {
    allowed: true,
    reason: null,
    tiers: tiers.map((tier) => ({ ...tier, current: tier.beforeStartMinutes === currentMinutes })),
    noShow: { feeKind: 'percent', feeValue: 10_000 },
    feeMinor: 0,
    refundMinor: 0,
    refundSplit: { gatewayMinor: 0, cashMinor: 0, terminalMinor: 0, voucherMinor: 0, creditMinor: 0, importedMinor: 0 },
    passUsesReturned: 0,
    passUsesKept: 0,
    refundTarget: 'credit',
    becomesDebt: false,
    freeUntil: '2026-10-29T17:00:00.000Z',
    ...rest,
  }
}

// Today 18:00–19:00 Squash Kurt 2, pay at the desk, 370 Kč (screen-booking-detail G22).
export const myBooking = (change: Partial<MyBookingDto> = {}): MyBookingDto => ({
  id: SQUASH_K2_ID,
  benefit: null,
  passUse: null,
  voucherMinor: 0,
  creditMinor: 0,
  gatewayMinor: 0,
  orderPayableMinor: change.payment?.outstandingMinor ?? 37000,
  orderCreditDrawMinor: 0,
  // A fee is due as it is charged, so all of it is past due; anything else a test states.
  owedMinor: change.fee?.outstandingMinor ?? 0,
  orderId: ORDER_ID,
  siblings: [],
  status: 'confirmed_unpaid',
  activity: { id: 'b0000000-0000-4000-8000-000000000001', name: 'Squash' },
  resource: {
    id: 'b1000000-0000-4000-8000-000000000002',
    name: 'Kurt 2',
    surface: 'wood',
    surfaceName: null,
    indoor: true,
  },
  date: '2026-10-30',
  startMinute: 1080,
  endMinute: 1140,
  startsAt: '2026-10-30T17:00:00.000Z',
  endsAt: '2026-10-30T18:00:00.000Z',
  minutes: 60,
  participants: [{ firstName: 'Jana', lastName: 'Nováková' }],
  lines: [
    {
      kind: 'court_time',
      label: null,
      addOnId: null,
      quantity: 1,
      unitPriceMinor: 37000,
      amountMinor: 37000,
      vatRateBp: 2100,
      startsAt: '2026-10-30T17:00:00.000Z',
      endsAt: '2026-10-30T18:00:00.000Z',
      resourceId: 'b1000000-0000-4000-8000-000000000002',
    },
  ],
  totalMinor: 37000,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 37000 },
  fee: null,
  qrToken: 'qr-squash-k2',
  cancellation: preview({ currentMinutes: 720, feeMinor: 18500, becomesDebt: true }),
  emailQueued: true,
  ...change,
})

export const summaryOf = (booking: MyBookingDto): MyBookingSummaryDto => ({
  id: booking.id,
  benefit: booking.benefit,
  passUse: booking.passUse,
  orderId: booking.orderId,
  siblings: booking.siblings,
  status: booking.status,
  activity: booking.activity,
  resource: booking.resource,
  date: booking.date,
  startMinute: booking.startMinute,
  endMinute: booking.endMinute,
  startsAt: booking.startsAt,
  endsAt: booking.endsAt,
  minutes: booking.minutes,
  totalMinor: booking.totalMinor,
  payment: booking.payment,
  fee: booking.fee,
  owedMinor: booking.owedMinor,
  orderPayableMinor: booking.orderPayableMinor,
})

const badminton = myBooking({
  id: BADMINTON_ID,
  activity: { id: 'b0000000-0000-4000-8000-000000000002', name: 'Badminton' },
  resource: {
    id: 'b1000000-0000-4000-8000-000000000011',
    name: 'Kurt 1',
    surface: null,
    surfaceName: null,
    indoor: true,
  },
  date: '2026-11-02',
  startMinute: 600,
  endMinute: 660,
  totalMinor: 32000,
  payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
})

export const upcoming: MyBookingSummaryDto[] = [
  summaryOf(myBooking({ siblings: [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }] })),
  summaryOf(
    myBooking({
      id: SQUASH_K3_ID,
      resource: {
        id: 'b1000000-0000-4000-8000-000000000003',
        name: 'Kurt 3',
        surface: 'wood',
        surfaceName: null,
        indoor: true,
      },
      siblings: [{ id: SQUASH_K2_ID, resourceName: 'Kurt 2' }],
    }),
  ),
  summaryOf(badminton),
  summaryOf(
    myBooking({
      id: 'b00c0000-0000-4000-8000-000000000004',
      date: '2026-11-03',
      status: 'confirmed_paid',
      payment: { state: 'paid', payLater: false, settledMinor: 37000, outstandingMinor: 0 },
    }),
  ),
]

const past = (id: number, change: Partial<MyBookingDto>) =>
  summaryOf(myBooking({ id: `b00c0000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}`, ...change }))

export const pastBookings: MyBookingSummaryDto[] = [
  past(1, { date: '2026-10-28', status: 'completed', payment: { ...myBooking().payment, state: 'paid' } }),
  past(2, {
    date: '2026-10-27',
    status: 'cancelled',
    fee: { amountMinor: 15000, outstandingMinor: 15000, waivedMinor: 0 },
  }),
  past(3, {
    date: '2026-10-26',
    status: 'no_show',
    fee: { amountMinor: 15000, outstandingMinor: 15000, waivedMinor: 0 },
  }),
  past(4, {
    date: '2026-10-25',
    status: 'cancelled',
    fee: null,
    siblings: [{ id: SQUASH_K3_ID, resourceName: 'Kurt 3' }],
  }),
  past(5, { date: '2026-10-24', status: 'expired' }),
]

const COUNTS_IN_ORDER: readonly MyBookingDto['status'][] = ['cancelled', 'expired']

// The api's order over its courts: what still counts, what is due of it (`MyBookingsMapper.orderMoneyOf`).
export const orderOf = (...courts: MyBookingSummaryDto[]): MyOrderSummaryDto => {
  const counted = courts.filter(({ status }) => !COUNTS_IN_ORDER.includes(status))
  const settledMinor = counted.reduce((total, court) => total + court.payment.settledMinor, 0)
  const outstandingMinor = counted.reduce((total, court) => total + court.payment.outstandingMinor, 0)
  const unpaid = settledMinor > 0 ? 'partly_paid' : 'unpaid'
  return {
    orderId: courts[0]?.orderId ?? ORDER_ID,
    bookings: courts,
    totalMinor: counted.reduce((total, court) => total + court.totalMinor, 0),
    payment: { state: outstandingMinor === 0 ? 'paid' : unpaid, payLater: true, settledMinor, outstandingMinor },
    benefit: null,
  }
}

// A booking as a one-court order of its own: the fixtures share one order id, and these are separate orders.
export const soloOrder = (booking: MyBookingSummaryDto) => orderOf({ ...booking, orderId: booking.id })

/** GET /me/orders pages `orders[scope]` the way the api does (pageNumber from 0) and records each query. */
export const myOrdersHandler = (
  orders: Partial<Record<MyBookingsScope, MyOrderSummaryDto[]>>,
  queries: URLSearchParams[] = [],
) =>
  http.get(ORDERS_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const query = new URL(request.url).searchParams
    queries.push(query)
    const all = orders[(query.get('scope') ?? 'upcoming') as MyBookingsScope] ?? []
    const pageSize = Number(query.get('pageSize') ?? 20)
    const pageNumber = Number(query.get('pageNumber') ?? 0)
    return HttpResponse.json({
      data: all.slice(pageNumber * pageSize, (pageNumber + 1) * pageSize),
      pageSize,
      pageNumber,
      pageCount: Math.ceil(all.length / pageSize),
      total: all.length,
    })
  })

/** GET /me/orders/:orderId answers the next of `answers` (the last one repeats). */
export const myOrderHandler = (answers: MyOrderDto[]) => {
  let reads = 0
  return http.get(`${ORDERS_URL}/:orderId`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    reads += 1
    return HttpResponse.json(answers[Math.min(reads, answers.length) - 1])
  })
}

/** GET /me/bookings/:id answers the next of `answers` (the last one repeats). */
export const myBookingHandler = (answers: (MyBookingDto | Response)[]) => {
  let reads = 0
  return http.get(DETAIL_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    reads += 1
    const answer = answers[Math.min(reads, answers.length) - 1]
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  })
}

/** POST /me/bookings/:id/cancel records each body and answers `answer`. */
export const cancelHandler = (bodies: unknown[], answer: MyBookingDto | Response) =>
  http.post(`${DETAIL_URL}/cancel`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    bodies.push(await request.json())
    return answer instanceof Response ? answer : HttpResponse.json(answer)
  })
