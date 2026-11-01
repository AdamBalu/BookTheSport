import { http, HttpResponse } from 'msw'

import { deskPayment } from './dailyPayments.mock'
import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CreditEntryDto,
  CustomerCreditDto,
  DeskPayoutReqDto,
  DeskTopUpReqDto,
  ErrorCode,
  RefundDto,
  RestoreExpiredReqDto,
} from 'src/api/model'

const API = 'http://localhost/api'

export const creditOf = (extra: Partial<CustomerCreditDto> = {}): CustomerCreditDto => ({
  balanceMinor: 124000,
  availableMinor: 124000,
  currency: 'CZK',
  expiresOn: '2027-10-12',
  lastTopUp: { at: '2026-10-12T10:00:00.000Z', amountMinor: 100000, tender: 'cash' },
  topUp: {
    presetsMinor: [50000, 100000, 200000, 500000],
    custom: { minMinor: 10000, maxMinor: 2000000 },
  },
  payoutAllowed: true,
  payoutCashMinor: 124000,
  restorableMinor: 0,
  ...extra,
})

export const creditEntry = (extra: Partial<CreditEntryDto> = {}): CreditEntryDto => ({
  id: 'ce000000-0000-4000-8000-000000000001',
  at: '2026-10-30T10:00:00.000Z',
  amountMinor: -37000,
  kind: 'booking',
  method: null,
  booking: { activityName: 'Squash', resourceName: 'Kurt 2', startsAt: '2026-10-30T17:00:00.000Z' },
  product: null,
  document: null,
  ...extra,
})

const paged = (data: CreditEntryDto[], pageNumber: number, pageCount: number) => ({
  data,
  pageNumber,
  pageSize: 20,
  pageCount,
  totalCount: data.length,
})

type Refusal = { status: number; code: ErrorCode; details?: string[] }

type CreditScenario = {
  credit?: () => CustomerCreditDto
  entries?: (pageNumber: number) => { rows: CreditEntryDto[]; pageCount: number }
  topUp?: (body: DeskTopUpReqDto) => Refusal | { balanceMinor: number; ready?: boolean }
  payout?: (body: DeskPayoutReqDto) => Refusal | RefundDto
  restore?: (body: RestoreExpiredReqDto) => Refusal | CustomerCreditDto
  seen?: { topUps: DeskTopUpReqDto[]; payouts: DeskPayoutReqDto[]; restores: RestoreExpiredReqDto[] }
}

const isRefusal = (answer: object): answer is Refusal => 'code' in answer

export const payoutRefund = (extra: Partial<RefundDto> = {}): RefundDto => ({
  id: 'ab000000-0000-4000-8000-000000000001',
  paymentId: null,
  amountMinor: 124000,
  target: 'original_method',
  tender: 'cash',
  status: 'accepted',
  reason: 'credit_payout',
  hasNote: false,
  at: '2026-11-01T10:00:00.000Z',
  staffName: 'Petra K.',
  ...extra,
})

export const creditHandlers = ({
  credit = () => creditOf(),
  entries = () => ({ rows: [creditEntry()], pageCount: 1 }),
  topUp,
  payout,
  restore,
  seen,
}: CreditScenario = {}) => [
  http.get(`${API}/customers/:customerId/credit`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(credit()) : unauthorized(),
  ),
  http.get(`${API}/customers/:customerId/credit/entries`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const pageNumber = Number(new URL(request.url).searchParams.get('pageNumber') ?? 0)
    const { rows, pageCount } = entries(pageNumber)
    return HttpResponse.json(paged(rows, pageNumber, pageCount))
  }),
  http.post(`${API}/reception/customers/:customerId/credit/top-ups`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as DeskTopUpReqDto
    seen?.topUps.push(body)
    const answer = topUp?.(body) ?? { balanceMinor: 124000 + body.amountMinor }
    if (isRefusal(answer)) return failure(answer.status, answer.code, answer.details)
    const payment = deskPayment({ tender: body.tender, amountMinor: body.amountMinor })
    const documents = payment.documents.map((document) => ({ ...document, ready: answer.ready ?? true }))
    return HttpResponse.json({ payment: { ...payment, documents }, balanceMinor: answer.balanceMinor }, { status: 201 })
  }),
  http.post(`${API}/reception/customers/:customerId/credit/payouts`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as DeskPayoutReqDto
    seen?.payouts.push(body)
    const answer = payout?.(body) ?? payoutRefund({ amountMinor: body.expectedMinor, tender: body.tender })
    return isRefusal(answer)
      ? failure(answer.status, answer.code, answer.details)
      : HttpResponse.json(answer, { status: 201 })
  }),
  http.post(`${API}/customers/:customerId/credit/restore-expired`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as RestoreExpiredReqDto
    seen?.restores.push(body)
    const answer = restore?.(body) ?? creditOf({ restorableMinor: 0 })
    return isRefusal(answer) ? failure(answer.status, answer.code, answer.details) : HttpResponse.json(answer)
  }),
]
