import { http, HttpResponse } from 'msw'

import { ORDER_ID, quoteOf } from './checkout.mock'
import { isAuthorized, unauthorized } from './respond'

import type {
  BillingDocumentDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  MyPaymentDto,
  PayOrderDto,
  RemainderMethod,
} from 'src/api/model'

const API = 'http://localhost/api'
export const PAYMENT_ID = 'd0000000-0000-4000-8000-000000000001'
export const GATEWAY_URL = 'https://gateway.test/pay/abc'

export const myPayment = (change: Partial<MyPaymentDto> = {}): MyPaymentDto => ({
  id: PAYMENT_ID,
  status: 'pending',
  outcome: 'pending',
  amountMinor: 37000,
  currency: 'CZK',
  createdAt: '2026-10-30T15:00:00.000Z',
  paidAt: null,
  tender: 'gateway',
  invoiceAllowed: true,
  items: [{ purpose: 'charge', activityName: 'Squash', resourceName: 'Kurt 2', bookingStatus: 'confirmed_unpaid' }],
  orderIds: [ORDER_ID],
  bookingIds: ['b0000000-0000-4000-8000-000000000001'],
  heldOrderId: ORDER_ID,
  redirectUrl: null,
  holdExpiresAt: '2026-10-30T15:35:00.000Z',
  documents: [],
  refunds: [],
  topUp: false,
  productName: null,
  productKind: null,
  membership: null,
  creditDrawMinor: 0,
  ...change,
})

export const receipt = (ready: boolean): MyPaymentDto['documents'][number] => ({
  id: 'e0000000-0000-4000-8000-000000000001',
  number: 'TEST-1a2b3c4d',
  kind: 'receipt',
  issuedAt: '2026-10-30T15:01:00.000Z',
  totalMinor: 37000,
  currency: 'CZK',
  testMode: true,
  ready,
})

/** GET /me/payments: one page of `payments`, or what the function answers now. */
export const myPaymentsHandler = (payments: MyPaymentDto[] | (() => MyPaymentDto[])) =>
  http.get(`${API}/me/payments`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const data = typeof payments === 'function' ? payments() : payments
    return HttpResponse.json({ data, pageSize: 20, pageNumber: 0, pageCount: 1, total: data.length })
  })

/** A document the old system issued (data migration, after close): no payment, its number kept. */
export const importedDocument = (change: Partial<BillingDocumentDto> = {}): BillingDocumentDto => ({
  id: 'e0000000-0000-4000-8000-0000000000a1',
  number: 'F20290003',
  kind: 'invoice',
  issuedAt: '2029-12-02T08:30:00.000Z',
  totalMinor: 125000,
  currency: 'CZK',
  testMode: false,
  ready: true,
  ...change,
})

/** GET /me/billing-documents/imported and the card's, one page of `documents` each (none by default). */
export const importedDocumentsHandlers = (documents: BillingDocumentDto[] = []) =>
  ['/me/billing-documents/imported', '/customers/:customerId/billing-documents/imported'].map((path) =>
    http.get(`${API}${path}`, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      return HttpResponse.json({ data: documents, pageSize: 10, pageNumber: 0, pageCount: 1, total: documents.length })
    }),
  )

/** GET /me/wallet: all the customer pages read of it is whether the centre takes money online. */
export const walletHandler = (online: boolean) =>
  http.get(`${API}/me/wallet`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json({
      balanceMinor: 0,
      availableMinor: 0,
      currency: 'CZK',
      expiresOn: null,
      expiryMonths: null,
      payoutAllowed: false,
      depositMinor: null,
      debtMinor: 0,
      topUp: { presetsMinor: [], custom: null, online },
    })
  })

/** A quote whose `remainderMethods` are `methods`. */
export const quoteWith =
  (methods: RemainderMethod[]) =>
  (body: Pick<BookingPriceRequestDto, 'courts'>): BookingPriceDto => {
    const quote = quoteOf(body)
    return quote.checkout ? { ...quote, checkout: { ...quote.checkout, remainderMethods: methods } } : quote
  }

/** POST /bookings/orders/:id/pay records each body and answers the next of `answers` (the last one repeats). */
export const payHandler = (bodies: PayOrderDto[], answers: Response[] = []) =>
  http.post(`${API}/bookings/orders/:orderId/pay`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    bodies.push((await request.json()) as PayOrderDto)
    const answer = answers[Math.min(bodies.length, answers.length) - 1]
    return (
      answer?.clone() ??
      HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, holdExpiresAt: null }, { status: 201 })
    )
  })

/** POST /me/payments/:id/refresh counts the calls and answers the next of `answers` (the last one repeats). */
export const refreshHandler = (answers: (MyPaymentDto | Response)[], calls: string[] = []) =>
  http.post(`${API}/me/payments/:paymentId/refresh`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    calls.push(String(params.paymentId))
    const answer = answers[Math.min(calls.length, answers.length) - 1]
    return answer instanceof Response ? answer.clone() : HttpResponse.json(answer ?? null)
  })

/** GET /me/payments/:id answers `payment`. */
export const myPaymentHandler = (payment: MyPaymentDto) =>
  http.get(`${API}/me/payments/:paymentId`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(payment) : unauthorized(),
  )

/** POST /me/payments/:id/cancel records the call and answers `payment`. */
export const cancelHandler = (payment: MyPaymentDto, calls: string[] = []) =>
  http.post(`${API}/me/payments/:paymentId/cancel`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    calls.push(String(params.paymentId))
    return HttpResponse.json(payment)
  })
