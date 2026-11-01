import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  DeskDueDto,
  DeskDueItemDto,
  DeskPaymentPreviewDto,
  DeskPaymentPreviewReqDto,
  ErrorCode,
  RecordedPaymentDto,
  RecordPaymentsDto,
} from 'src/api/model'

const API = 'http://localhost/api/reception/payments'
const CUSTOMER_ID = 'c0000000-0000-4000-8000-0000000000e1'
const ORDER_ID = '5e000000-0000-4000-8000-000000000001'

export const bookingItem: DeskDueItemDto = {
  duePartId: 'd0000000-0000-4000-8000-000000000001',
  bookingId: 'b0000000-0000-4000-8000-000000000001',
  orderId: ORDER_ID,
  kind: 'charge',
  activityName: 'Squash',
  resourceName: 'Kurt 5',
  startsAt: '2026-11-12T17:30:00.000Z',
  outstandingMinor: 37000,
}

export const debtItem: DeskDueItemDto = {
  duePartId: 'd0000000-0000-4000-8000-000000000002',
  bookingId: 'b0000000-0000-4000-8000-000000000002',
  orderId: '5e000000-0000-4000-8000-000000000002',
  kind: 'fee',
  activityName: 'Squash',
  resourceName: 'Kurt 4',
  startsAt: '2026-10-22T16:00:00.000Z',
  outstandingMinor: 18500,
}

export const deskDue = (items: DeskDueItemDto[], extra: Partial<DeskDueDto['customer']> = {}): DeskDueDto => ({
  customer: { id: CUSTOMER_ID, name: 'Filip Novotný', anonymised: false, ...extra },
  items,
  currency: 'CZK',
  creditAvailableMinor: 0,
})

// The api's figures, which the dialog must show as they are; `change` and `rounding` prove it worked nothing out.
export const previewOf = (
  { tenders }: DeskPaymentPreviewReqDto,
  { change = null, rounding = 0 }: { change?: number | null; rounding?: number } = {},
): DeskPaymentPreviewDto => ({
  totalMinor: tenders.reduce((sum, tender) => sum + tender.amountMinor, 0),
  tenders: tenders.map(({ tender, amountMinor }) => ({
    tender,
    dueMinor: amountMinor,
    amountMinor: tender === 'cash' ? amountMinor + rounding : amountMinor,
    roundingMinor: tender === 'cash' ? rounding : 0,
    changeMinor: tender === 'cash' ? change : null,
  })),
})

export const recordedPayment = (extra: Partial<RecordedPaymentDto> = {}): RecordedPaymentDto => ({
  id: 'a0000000-0000-4000-8000-000000000001',
  tender: 'cash',
  amountMinor: 55500,
  roundingMinor: 0,
  tenderedMinor: 60000,
  changeMinor: 4500,
  receipt: {
    id: 'f0000000-0000-4000-8000-000000000001',
    number: 'JIH-2026-000123',
    kind: 'receipt',
    issuedAt: '2026-10-31T10:00:00.000Z',
    totalMinor: 55500,
    currency: 'CZK',
    testMode: false,
    ready: true,
  },
  ...extra,
})

type TakePaymentScenario = {
  due: () => DeskDueDto
  preview?: (body: DeskPaymentPreviewReqDto) => DeskPaymentPreviewDto
  record?: (body: RecordPaymentsDto) => RecordedPaymentDto[] | { status: number; code: ErrorCode; details?: string[] }
  seen?: { previews: DeskPaymentPreviewReqDto[]; records: RecordPaymentsDto[]; dueQueries: string[] }
}

export const takePaymentHandlers = ({
  due,
  preview = (body) => previewOf(body),
  record,
  seen,
}: TakePaymentScenario) => [
  http.get(`${API}/due`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.dueQueries.push(new URL(request.url).search)
    return HttpResponse.json(due())
  }),
  http.post(`${API}/preview`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as DeskPaymentPreviewReqDto
    seen?.previews.push(body)
    return HttpResponse.json(preview(body))
  }),
  http.post(API, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as RecordPaymentsDto
    seen?.records.push(body)
    const answer = record?.(body) ?? [recordedPayment()]
    if (!Array.isArray(answer)) return failure(answer.status, answer.code, answer.details)
    return HttpResponse.json({ payments: answer }, { status: 201 })
  }),
]
