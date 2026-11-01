import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  AnonymiseCustomerDto,
  AnonymisedCustomerDto,
  CustomerErasurePreviewDto,
  CustomerExportDto,
  ErrorCode,
  RetentionDto,
  RetentionImpactDto,
} from 'src/api/model'

const CUSTOMERS_URL = 'http://localhost/api/customers'
const RETENTION_URL = 'http://localhost/api/customer-data/retention'

const CSV_HEADER = 'Číslo;Jméno;Příjmení\r\n'

export const erasurePreview = (fields: Partial<CustomerErasurePreviewDto> = {}): CustomerErasurePreviewDto => ({
  upcomingBookings: 0,
  debtMinor: 0,
  creditMinor: 0,
  passMinor: 0,
  currency: 'CZK',
  payoutAllowed: false,
  blockers: [],
  mergedProfiles: 0,
  hasLogin: false,
  ...fields,
})

export const erasurePreviewHandler = (result: () => CustomerErasurePreviewDto) =>
  http.get(`${CUSTOMERS_URL}/:customerId/erasure-preview`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(result()) : unauthorized(),
  )

export const anonymiseHandler = (onBody: (body: AnonymiseCustomerDto) => void = () => undefined) =>
  http.post(`${CUSTOMERS_URL}/:customerId/anonymise`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody((await request.json()) as AnonymiseCustomerDto)
    return HttpResponse.json<AnonymisedCustomerDto>({ anonymisedAt: '2026-10-30T10:00:00.000Z' })
  })

export const anonymiseFailsHandler = (status: number, code: ErrorCode) =>
  http.post(`${CUSTOMERS_URL}/:customerId/anonymise`, () => failure(status, code))

export const customerCopyHandler = (onCall: () => void = () => undefined) =>
  http.post(`${CUSTOMERS_URL}/:customerId/data-export`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall()
    return HttpResponse.json({ format: 'bookthesport.personal-data/1' })
  })

export const listExportHandler = (rows: number, onBody: (body: CustomerExportDto) => void = () => undefined) =>
  http.post(`${CUSTOMERS_URL}/export`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody((await request.json()) as CustomerExportDto)
    return new HttpResponse(`${CSV_HEADER}${'1;Eva;Svobodová\r\n'.repeat(rows)}`, {
      headers: { 'Content-Type': 'text/csv' },
    })
  })

export const listExportFailsHandler = () => http.post(`${CUSTOMERS_URL}/export`, () => failure(500, 'INTERNAL'))

export const retentionHandlers = (
  initial: RetentionDto,
  impact: (months: number) => number,
  onSave: (months: number) => RetentionDto | null = (months) => ({ anonymiseAfterMonths: months, nextRunCount: 1 }),
) => [
  http.get(RETENTION_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(initial) : unauthorized())),
  http.get(`${RETENTION_URL}/impact`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const months = Number(new URL(request.url).searchParams.get('months'))
    return HttpResponse.json<RetentionImpactDto>({ months, affected: impact(months) })
  }),
  http.put(RETENTION_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const { anonymiseAfterMonths } = (await request.json()) as { anonymiseAfterMonths: number }
    const answer = onSave(anonymiseAfterMonths)
    return answer ? HttpResponse.json(answer) : failure(500, 'INTERNAL')
  }),
]
