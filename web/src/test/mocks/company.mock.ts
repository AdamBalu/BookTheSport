import { delay, http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CompanyDto,
  ErrorCode,
  NumberSeriesDto,
  PatchCompanyDto,
  PatchNumberSeriesDto,
  PaymentGatewayDto,
  PaymentGatewayModePreviewDto,
  PaymentGatewayTestDto,
  PutPaymentGatewayDto,
} from 'src/api/model'

const COMPANY_URL = 'http://localhost/api/company'
const SERIES_URL = 'http://localhost/api/number-series'
const GATEWAY_URL = 'http://localhost/api/payment-gateway'

export const jihCompany: CompanyDto = {
  legalName: 'Sportcentrum Jih s.r.o.',
  ico: '87654321',
  dic: 'CZ87654321',
  addressLines: ['Jižní 1234/5', '639 00 Brno'],
  country: 'CZ',
  vatPayer: true,
  currency: 'CZK',
  complete: true,
}

const jihSeries: NumberSeriesDto[] = [
  { kind: 'receipt', pattern: 'JIH-{YYYY}-{NNNNNN}', year: 2026, nextNumber: 123 },
  { kind: 'invoice', pattern: 'F{YYYY}-{NNNN}', year: 2026, nextNumber: 33 },
  { kind: 'credit_note', pattern: 'O{YYYY}-{NNNN}', year: 2026, nextNumber: 7 },
]

const SETUP = {
  notifyUrl: 'https://jih.bookthesport.test/api/payments/comgate/notify',
  serverIps: ['203.0.113.10'],
}

export const disconnectedGateway: PaymentGatewayDto = { account: null, ...SETUP, liveAllowed: false }

export const testGateway: PaymentGatewayDto = {
  account: {
    provider: 'comgate',
    merchantIdMasked: '•••• 3456',
    testMode: true,
    secretChangedAt: '2026-09-02T10:00:00.000Z',
  },
  ...SETUP,
  liveAllowed: false,
}

const comgateAnswer: PaymentGatewayTestDto = {
  ok: true,
  methods: ['CARD_CZ_COMGATE', 'BANK_CZ_CS_P', 'APPLEPAY_REDIRECT', 'GOOGLEPAY_REDIRECT'],
}

type Seed = {
  company?: CompanyDto
  series?: NumberSeriesDto[]
  gateway?: PaymentGatewayDto
  test?: PaymentGatewayTestDto
}

const complete = (company: CompanyDto) => ({
  ...company,
  complete: company.legalName !== '' && company.ico !== null && company.addressLines.length > 0,
})

// "Firma a platby" over one in-memory centre; every route asserts the token, as the api does. A test answers the next
// credentials with an api error (`refuseNextCredentials`) or holds them until it lets go (`holdCredentials`).
export const companyStore = ({
  company = jihCompany,
  series = jihSeries,
  gateway = testGateway,
  test = comgateAnswer,
}: Seed = {}) => {
  const db = {
    company: { ...company },
    series: series.map((row) => ({ ...row })),
    gateway: { ...gateway },
    test,
  }
  const requests: { method: string; url: string; body: unknown }[] = []
  const control: {
    refuseNextCredentials?: { status: number; code: ErrorCode }
    holdCredentials?: Promise<void>
    preview: PaymentGatewayModePreviewDto
    previewFails?: boolean
  } = { preview: { futureBookingCount: 0, debtCount: 0, creditMinor: 0, holdingCount: 0 } }
  const record = async (request: Request) => {
    const body: unknown = await request.json().catch(() => null)
    requests.push({ method: request.method, url: new URL(request.url).pathname, body })
    return body
  }
  const handlers = [
    http.get(COMPANY_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(db.company) : unauthorized())),
    http.patch(COMPANY_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const patch = (await record(request)) as PatchCompanyDto
      db.company = complete({ ...db.company, ...patch })
      return HttpResponse.json(db.company)
    }),
    http.get(SERIES_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(db.series) : unauthorized())),
    http.patch(`${SERIES_URL}/:kind`, async ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const patch = (await record(request)) as PatchNumberSeriesDto
      const row = db.series.find((item) => item.kind === params.kind)
      if (!row) return failure(404, 'NOT_FOUND')
      if (patch.nextNumber !== undefined && patch.nextNumber < row.nextNumber) return failure(409, 'NUMBER_GOES_DOWN')
      if (patch.pattern !== undefined && !patch.pattern.includes('{N')) return failure(400, 'NUMBER_SERIES_INVALID')
      Object.assign(row, patch)
      return HttpResponse.json(row)
    }),
    http.get(GATEWAY_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(db.gateway) : unauthorized())),
    http.put(GATEWAY_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await record(request)) as PutPaymentGatewayDto
      await control.holdCredentials
      await delay(0)
      const refusal = control.refuseNextCredentials
      if (refusal) {
        control.refuseNextCredentials = undefined
        return failure(refusal.status, refusal.code)
      }
      db.gateway = {
        ...db.gateway,
        account: {
          provider: 'comgate',
          merchantIdMasked: `•••• ${body.merchantId.slice(-4)}`,
          testMode: true,
          secretChangedAt: '2026-10-31T10:00:00.000Z',
        },
      }
      return HttpResponse.json(db.gateway)
    }),
    http.delete(GATEWAY_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      await record(request)
      db.gateway = { ...db.gateway, account: null }
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(`${GATEWAY_URL}/mode/preview`, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      if (control.previewFails) return failure(502, 'GATEWAY_UNAVAILABLE')
      return HttpResponse.json(control.preview)
    }),
    http.patch(`${GATEWAY_URL}/mode`, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const { testMode } = (await record(request)) as { testMode: boolean }
      if (!db.gateway.account) return failure(404, 'NOT_FOUND')
      db.gateway = { ...db.gateway, account: { ...db.gateway.account, testMode } }
      return HttpResponse.json(db.gateway)
    }),
    http.post(`${GATEWAY_URL}/test`, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      await record(request)
      return HttpResponse.json(db.test)
    }),
  ]
  return { db, requests, control, handlers }
}
