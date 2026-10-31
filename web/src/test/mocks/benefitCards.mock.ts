import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  BenefitProviderDto,
  BenefitProvidersDto,
  BenefitReportDto,
  CreateBenefitProviderDto,
  ErrorCode,
  UpdateBenefitProviderDto,
} from 'src/api/model'

const PROVIDERS_URL = 'http://localhost/api/benefit-providers'
const REPORT_URL = 'http://localhost/api/benefit-report'

export const SQUASH = { id: 'b00c0000-0000-4000-8000-000000050001', name: 'Squash' }
const BADMINTON = { id: 'b00c0000-0000-4000-8000-000000050002', name: 'Badminton' }
export const TENIS_ACTIVITY = { id: 'b00c0000-0000-4000-8000-000000050003', name: 'Tenis' }

export const multiSport: BenefitProviderDto = {
  id: 'b00c0000-0000-4000-8000-000000060001',
  name: 'MultiSport',
  mark: 'MS',
  enabled: true,
  coverage: [{ activityId: SQUASH.id, minutesPerCard: 30 }],
}
export const studentConfirmations: BenefitProviderDto = {
  id: 'b00c0000-0000-4000-8000-000000060002',
  name: 'Studentská potvrzení',
  mark: 'SP',
  enabled: false,
  coverage: [{ activityId: BADMINTON.id, minutesPerCard: 30 }],
}

// Mirrors the design's seed for last month (§9): sub-rows per activity, a provider that is off keeps its row.
export const septemberReport: BenefitReportDto = {
  month: '2026-09',
  unresolved: 3,
  providers: [
    {
      providerId: multiSport.id,
      name: multiSport.name,
      visits: 49,
      cards: 119,
      noShows: 2,
      remainderMinor: 45_000,
      activities: [
        { activityId: SQUASH.id, name: SQUASH.name, visits: 37, cards: 71, noShows: 2, remainderMinor: 45_000 },
        { activityId: BADMINTON.id, name: BADMINTON.name, visits: 12, cards: 48, noShows: 0, remainderMinor: 0 },
      ],
    },
    {
      providerId: studentConfirmations.id,
      name: studentConfirmations.name,
      visits: 5,
      cards: 10,
      noShows: 0,
      remainderMinor: 0,
      activities: [
        { activityId: BADMINTON.id, name: BADMINTON.name, visits: 5, cards: 10, noShows: 0, remainderMinor: 0 },
      ],
    },
  ],
}

type Failure = { status: number; code: ErrorCode }

const emptyReport = (month: string): BenefitReportDto => ({ month, unresolved: 0, providers: [] })

// The api's providers and report as one record; the next write can be made to fail (a `status` of 0 drops the
// connection), and its answer can be held back until `hold` settles.
export const benefitStore = (seed?: Partial<BenefitProvidersDto>, reports: Record<string, BenefitReportDto> = {}) => {
  const state: {
    list: BenefitProvidersDto
    failNext?: Failure
    hold?: Promise<unknown>
    reportStatus?: number
  } = {
    list: {
      providers: [multiSport, studentConfirmations],
      activities: [SQUASH, BADMINTON, TENIS_ACTIVITY],
      checkInOff: false,
      ...seed,
    },
  }
  const patched: UpdateBenefitProviderDto[] = []
  const coverage: { activityId: string; minutesPerCard: number | null }[] = []
  const created: CreateBenefitProviderDto[] = []
  const csvMonths: string[] = []

  const refuse = () => {
    const pending = state.failNext
    if (!pending) return null
    state.failNext = undefined
    return pending.status === 0 ? HttpResponse.error() : failure(pending.status, pending.code)
  }
  const replace = (providerId: string, change: (provider: BenefitProviderDto) => BenefitProviderDto) => {
    state.list = {
      ...state.list,
      providers: state.list.providers.map((provider) => (provider.id === providerId ? change(provider) : provider)),
    }
    return HttpResponse.json(state.list.providers.find((provider) => provider.id === providerId))
  }

  const handlers = [
    http.get(PROVIDERS_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(state.list) : unauthorized())),
    http.post(PROVIDERS_URL, async ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as CreateBenefitProviderDto
      created.push(body)
      const refused = refuse()
      if (refused) return refused
      const provider: BenefitProviderDto = {
        id: 'b00c0000-0000-4000-8000-000000060009',
        ...body,
        enabled: false,
        coverage: [],
      }
      state.list = { ...state.list, providers: [...state.list.providers, provider] }
      return HttpResponse.json(provider, { status: 201 })
    }),
    http.patch(`${PROVIDERS_URL}/:providerId`, async ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const body = (await request.json()) as UpdateBenefitProviderDto
      patched.push(body)
      await state.hold
      return refuse() ?? replace(String(params.providerId), (provider) => ({ ...provider, ...body }))
    }),
    http.put(`${PROVIDERS_URL}/:providerId/coverage/:activityId`, async ({ request, params }) => {
      if (!isAuthorized(request)) return unauthorized()
      const { minutesPerCard } = (await request.json()) as { minutesPerCard: number | null }
      const activityId = String(params.activityId)
      coverage.push({ activityId, minutesPerCard })
      await state.hold
      return (
        refuse() ??
        replace(String(params.providerId), (provider) => {
          const others = provider.coverage.filter((row) => row.activityId !== activityId)
          return {
            ...provider,
            coverage: minutesPerCard === null ? others : [...others, { activityId, minutesPerCard }],
          }
        })
      )
    }),
    http.get(REPORT_URL, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      if (state.reportStatus) return HttpResponse.json({}, { status: state.reportStatus })
      const month = new URL(request.url).searchParams.get('month') ?? ''
      return HttpResponse.json(reports[month] ?? emptyReport(month))
    }),
    http.get(`${REPORT_URL}/visits.csv`, ({ request }) => {
      if (!isAuthorized(request)) return unauthorized()
      csvMonths.push(new URL(request.url).searchParams.get('month') ?? '')
      return new HttpResponse('date;start', { headers: { 'Content-Type': 'text/csv' } })
    }),
  ]
  return { state, patched, coverage, created, csvMonths, handlers }
}
