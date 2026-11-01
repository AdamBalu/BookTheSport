import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  BillingDocumentDto,
  CreateRefundDto,
  DailyPaymentsDto,
  DailyRowDto,
  DeskPaymentDto,
  ErrorCode,
  InvoiceRequestDto,
  OpenItemDto,
  ReceptionBookingDto,
  RefundRowDto,
  ResolveRefundDto,
  WriteOffDto,
} from 'src/api/model'

const API = 'http://localhost/api'
const PAYMENT_ID = 'a0000000-0000-4000-8000-000000000011'
const CUSTOMER = { id: 'c0000000-0000-4000-8000-0000000000e1', name: 'Filip Novotný', anonymised: false }
const ANONYMOUS = { id: 'c0000000-0000-4000-8000-0000000000e2', name: 'x', anonymised: true }

const page = <T>(data: T[]) => ({ data, total: data.length, pageNumber: 0, pageSize: 50, pageCount: 1 })

const row = (extra: Partial<DailyRowDto>): DailyRowDto => ({
  id: 'a0000000-0000-4000-8000-000000000011',
  kind: 'payment',
  paymentId: PAYMENT_ID,
  at: '2026-11-12T17:04:00.000Z',
  customer: CUSTOMER,
  item: { kind: 'booking', names: ['Kurt 5'], withFee: true },
  method: 'cash',
  staffName: 'Petra K.',
  amountMinor: 55500,
  documentNumber: 'JIH-2026-000123',
  testMode: false,
  ...extra,
})

export const dailyRows = {
  payment: row({}),
  test: row({
    id: 'a0000000-0000-4000-8000-000000000012',
    method: 'online',
    staffName: null,
    amountMinor: 37000,
    customer: { ...CUSTOMER, name: 'Lucie Marková' },
    item: { kind: 'booking', names: ['Kurt 2'], withFee: false },
    testMode: true,
  }),
  refund: row({
    id: 'e0000000-0000-4000-8000-000000000013',
    kind: 'refund',
    amountMinor: -12000,
    customer: { ...CUSTOMER, name: 'Ondřej Beneš' },
    item: { kind: 'booking', names: ['Kurt 3'], withFee: false },
    documentNumber: null,
  }),
  anonymised: row({
    id: 'a0000000-0000-4000-8000-000000000014',
    amountMinor: 20500,
    customer: ANONYMOUS,
    item: { kind: 'fee', names: [], withFee: false },
  }),
}

export const dailyDay = (rows: DailyRowDto[] = Object.values(dailyRows)): DailyPaymentsDto => ({
  date: '2026-11-12',
  currency: 'CZK',
  rows: page(rows),
  byMethod: [
    { method: 'cash', count: 3, refundCount: 1, testCount: 0, sumMinor: 108000 },
    { method: 'card_terminal', count: 2, refundCount: 0, testCount: 0, sumMinor: 70000 },
    { method: 'online', count: 0, refundCount: 0, testCount: 1, sumMinor: 0 },
    { method: 'voucher', count: 0, refundCount: 0, testCount: 0, sumMinor: 0 },
  ],
  byStaff: [
    {
      staffMemberId: 'd0000000-0000-4000-8000-000000000001',
      name: 'Petra K.',
      count: 3,
      refundCount: 0,
      sumMinor: 120000,
    },
  ],
  staffOptions: [
    { staffMemberId: 'd0000000-0000-4000-8000-000000000001', name: 'Petra K.' },
    { staffMemberId: 'd0000000-0000-4000-8000-000000000002', name: 'Lenka D.' },
  ],
  drawer: { cashInMinor: 120000, cashOutMinor: 12000, cashNetMinor: 108000 },
})

export const deskReceipt: BillingDocumentDto = {
  id: 'f0000000-0000-4000-8000-000000000011',
  number: 'JIH-2026-000128',
  kind: 'receipt',
  issuedAt: '2026-11-12T17:04:00.000Z',
  totalMinor: 37000,
  currency: 'CZK',
  testMode: false,
  ready: true,
}

export const deskPayment = (extra: Partial<DeskPaymentDto> = {}): DeskPaymentDto => ({
  id: PAYMENT_ID,
  tender: 'gateway',
  status: 'paid',
  amountMinor: 37000,
  roundingMinor: 0,
  tenderedMinor: null,
  currency: 'CZK',
  paidAt: '2026-11-12T17:04:00.000Z',
  testMode: false,
  customer: CUSTOMER,
  recordedByName: 'Petra K.',
  parts: [],
  refundableMinor: 25000,
  invoiceAllowed: true,
  refunds: [],
  documents: [deskReceipt],
  ...extra,
})

export const openItem = (extra: Partial<OpenItemDto> = {}): OpenItemDto => ({
  duePartId: 'd1000000-0000-4000-8000-000000000001',
  bookingId: 'b1000000-0000-4000-8000-000000000001',
  orderId: '5e000000-0000-4000-8000-000000000011',
  kind: 'fee',
  activityName: 'Tenis',
  resourceName: 'Kurt 1',
  startsAt: '2026-10-03T16:00:00.000Z',
  outstandingMinor: 20500,
  customer: ANONYMOUS,
  dueAt: '2026-10-03T16:00:00.000Z',
  ...extra,
})

export const refundRow = (extra: Partial<RefundRowDto> = {}): RefundRowDto => ({
  id: 'e0000000-0000-4000-8000-000000000021',
  paymentId: PAYMENT_ID,
  amountMinor: 37000,
  target: 'original_method',
  tender: 'gateway',
  status: 'needs_check',
  reason: 'customer_request',
  hasNote: false,
  at: '2026-11-12T15:57:00.000Z',
  staffName: 'Lenka D.',
  customer: { ...CUSTOMER, name: 'Lucie Marková' },
  document: null,
  ...extra,
})

export const dailyHandlers = ({
  day = () => dailyDay(),
  open = () => [openItem()],
  seen,
}: {
  day?: () => DailyPaymentsDto
  open?: () => OpenItemDto[]
  seen?: { daily?: string[]; writeOffs?: WriteOffDto[] }
} = {}) => [
  http.get(`${API}/reception/payments/daily`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.daily?.push(new URL(request.url).search)
    return HttpResponse.json(day())
  }),
  http.get(`${API}/reception/payments/open-items`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(page(open())) : unauthorized(),
  ),
  http.post(`${API}/due-parts/:id/write-off`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.writeOffs?.push((await request.json()) as WriteOffDto)
    return new HttpResponse(null, { status: 204 })
  }),
]

export const deskPaymentHandlers = ({
  payment = () => deskPayment(),
  refund,
  invoice,
  booking,
  seen,
  preview,
}: {
  payment?: () => DeskPaymentDto
  preview?: (amountMinor: number) => number
  refund?: () => { status: number; code: ErrorCode; details?: string[] } | null
  invoice?: () => { status: number; code: ErrorCode } | null
  booking?: () => Partial<ReceptionBookingDto>
  seen?: { refunds?: CreateRefundDto[]; invoices?: InvoiceRequestDto[] }
} = {}) => [
  http.get(`${API}/reception/payments/${PAYMENT_ID}`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(payment()) : unauthorized(),
  ),
  http.get(`${API}/payments/${PAYMENT_ID}/refunds/preview`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const amountMinor = Number(new URL(request.url).searchParams.get('amountMinor'))
    const handedOverMinor = preview?.(amountMinor) ?? amountMinor
    return HttpResponse.json({ amountMinor, roundingMinor: handedOverMinor - amountMinor, handedOverMinor })
  }),
  http.post(`${API}/payments/${PAYMENT_ID}/refunds`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.refunds?.push((await request.json()) as CreateRefundDto)
    const refused = refund?.()
    if (refused) return failure(refused.status, refused.code, refused.details)
    return HttpResponse.json([], { status: 201 })
  }),
  http.post(`${API}/reception/payments/${PAYMENT_ID}/invoice`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.invoices?.push((await request.json()) as InvoiceRequestDto)
    const refused = invoice?.()
    if (refused) return failure(refused.status, refused.code)
    return HttpResponse.json(deskReceipt, { status: 201 })
  }),
  http.get(`${API}/reception/bookings/:id`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json({ status: 'completed', ...booking?.() }) : unauthorized(),
  ),
]

export const refundsHandlers = ({
  rows = () => [refundRow()],
  overtaken = [],
  resolve,
  seen,
}: {
  rows?: () => RefundRowDto[]
  overtaken?: string[]
  resolve?: () => { status: number; code: ErrorCode } | null
  seen?: { queries?: string[]; resolved?: ResolveRefundDto[] }
} = {}) => [
  http.get(`${API}/refunds`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const { search, searchParams } = new URL(request.url)
    seen?.queries?.push(search)
    const toCheck = ({ id, status }: RefundRowDto) =>
      status === 'needs_check' || (status === 'failed' && !overtaken.includes(id))
    const wanted = searchParams.get('section') === 'check'
    return HttpResponse.json(page(rows().filter((row) => toCheck(row) === wanted)))
  }),
  http.post(`${API}/refunds/:id/resolve`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.resolved?.push((await request.json()) as ResolveRefundDto)
    const refused = resolve?.()
    if (refused) return failure(refused.status, refused.code)
    return HttpResponse.json(refundRow())
  }),
]
