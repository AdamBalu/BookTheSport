import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'
import { recordedPayment } from './takePayment.mock'

import type {
  AdjustPassReqDto,
  DrawPassReqDto,
  ErrorCode,
  HoldingAllowanceDto,
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingsDto,
  HoldingVoucherDto,
  ProductSaleDto,
  RecordProductSaleDto,
  ShopProductDto,
  VoidHoldingDto,
  VoidImportedDto,
  VoidMembershipDto,
  VoidPreviewDto,
} from 'src/api/model'

const API = 'http://localhost/api/reception'

type Refusal = { status: number; code: ErrorCode; details?: string[] }

export const squashUses: HoldingAllowanceDto = {
  id: 'ac000000-0000-4000-8000-000000000001',
  activityId: 'ad000000-0000-4000-8000-000000000001',
  activityName: 'Squash',
  bookable: true,
  usesGranted: 5,
  remaining: 3,
  minutesPerUse: 60,
}

export const mix8: HoldingPassDto = {
  id: 'ab000000-0000-4000-8000-000000000001',
  name: 'Mix 8',
  validFrom: '2026-09-21',
  validUntil: '2027-03-21',
  state: 'usable',
  fromMembership: false,
  refundable: true,
  importedVoidable: false,
  allowances: [
    squashUses,
    {
      id: 'ac000000-0000-4000-8000-000000000002',
      activityId: 'ad000000-0000-4000-8000-000000000002',
      activityName: 'Sauna',
      bookable: false,
      usesGranted: 1,
      remaining: 1,
      minutesPerUse: 60,
    },
  ],
}

export const squash10: HoldingPassDto = {
  ...mix8,
  id: 'ab000000-0000-4000-8000-000000000002',
  name: 'Squash 10×',
  allowances: [{ ...squashUses, usesGranted: 10, remaining: 7 }],
}

export const yearly: HoldingMembershipDto = {
  id: 'ab000000-0000-4000-8000-000000000003',
  name: 'Členství roční',
  periodMonths: 12,
  startsOn: '2026-01-01',
  endsOn: '2026-12-31',
  state: 'active',
  groupName: 'Členové',
  horizonDays: 21,
  freeMinutes: null,
  renewProductId: null,
  importedVoidable: false,
}

export const voucher1000: HoldingVoucherDto = {
  id: 'ab000000-0000-4000-8000-000000000004',
  name: 'Poukaz 1 000 Kč',
  last4: '3F7K',
  faceValueMinor: 100000,
  remainingMinor: 80000,
  validUntil: '2027-03-31',
  state: 'usable',
  hasPdf: true,
}

export const noHoldings: HoldingsDto = { passes: [], memberships: [], vouchers: [] }

export const shopMix8: ShopProductDto = {
  id: 'ae000000-0000-4000-8000-000000000001',
  kind: 'pass',
  name: 'Mix 8',
  priceMinor: 180000,
  validityMonths: 6,
  validUntilDate: null,
  periodMonths: null,
  items: [
    { activityId: 'ad000000-0000-4000-8000-000000000001', activityName: 'Squash', uses: 5, minutesPerUse: 60 },
    { activityId: 'ad000000-0000-4000-8000-000000000002', activityName: 'Sauna', uses: 1, minutesPerUse: 60 },
  ],
  grantsGroupName: null,
  horizonDays: null,
  freeMinutes: null,
  voucherValueMinor: null,
  startChoice: null,
  renewsMembershipId: null,
  startsOnIfBought: null,
  endsOnIfBought: null,
}

export const shopMembership: ShopProductDto = {
  ...shopMix8,
  id: 'ae000000-0000-4000-8000-000000000002',
  kind: 'membership',
  name: 'Členství roční',
  priceMinor: 480000,
  validityMonths: null,
  periodMonths: 12,
  items: [],
  grantsGroupName: 'Členové',
  horizonDays: 21,
  freeMinutes: 120,
  startsOnIfBought: '2026-11-01',
  endsOnIfBought: '2027-10-31',
}

export const shopVoucher: ShopProductDto = {
  ...shopMix8,
  id: 'ae000000-0000-4000-8000-000000000003',
  kind: 'gift_voucher',
  name: 'Poukaz 1 000 Kč',
  priceMinor: 100000,
  validityMonths: 12,
  items: [],
  voucherValueMinor: 100000,
  startChoice: null,
}

export const soldPass = (extra: Partial<ProductSaleDto> = {}): ProductSaleDto => ({
  orderId: 'af000000-0000-4000-8000-000000000001',
  payments: { payments: [recordedPayment({ amountMinor: 180000, tenderedMinor: 200000, changeMinor: 20000 })] },
  pass: mix8,
  membership: null,
  voucher: null,
  ...extra,
})

type Seen = {
  sales: RecordProductSaleDto[]
  draws: DrawPassReqDto[]
  adjusts: AdjustPassReqDto[]
  voids: (VoidHoldingDto | VoidMembershipDto)[]
  importedVoids: VoidImportedDto[]
  voidPaths: string[]
  previews: string[]
}

export const seenHoldings = (): Seen => ({
  sales: [],
  draws: [],
  adjusts: [],
  voids: [],
  importedVoids: [],
  voidPaths: [],
  previews: [],
})

type HoldingsScenario = {
  holdings?: () => HoldingsDto
  shop?: () => ShopProductDto[]
  sell?: (body: RecordProductSaleDto) => ProductSaleDto | Refusal
  voidPreview?: () => VoidPreviewDto | Refusal
  voidWrite?: () => Refusal | null
  seen?: Seen
}

const isRefusal = (answer: object): answer is Refusal => 'code' in answer

export const voidPreviewOf = (refundableMinor: number, cashMinor = refundableMinor): VoidPreviewDto => ({
  refundableMinor,
  refundSplit: { gatewayMinor: 0, cashMinor, terminalMinor: 0, creditMinor: 0 },
})

// The customers list asks whether the old system left vouchers; most scenarios have none.
export const noImportedVouchers = http.get(`${API}/vouchers/imported`, () =>
  HttpResponse.json({ data: [], pageSize: 20, pageNumber: 0, pageCount: 0, total: 0 }),
)

export const holdingsHandlers = ({
  holdings = () => noHoldings,
  shop = () => [shopMix8, shopMembership, shopVoucher],
  sell = () => soldPass(),
  voidPreview = () => voidPreviewOf(135000),
  voidWrite = () => null,
  seen,
}: HoldingsScenario = {}) => [
  http.get(`${API}/customers/:customerId/holdings`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(holdings()) : unauthorized(),
  ),
  http.get(`${API}/products`, ({ request }) => (isAuthorized(request) ? HttpResponse.json(shop()) : unauthorized())),
  http.post(`${API}/product-sales`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as RecordProductSaleDto
    seen?.sales.push(body)
    const answer = sell(body)
    return isRefusal(answer)
      ? failure(answer.status, answer.code, answer.details)
      : HttpResponse.json(answer, { status: 201 })
  }),
  http.post(`${API}/passes/:id/draw`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.draws.push((await request.json()) as DrawPassReqDto)
    return HttpResponse.json(mix8)
  }),
  http.post(`${API}/passes/:id/adjust`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.adjusts.push((await request.json()) as AdjustPassReqDto)
    return HttpResponse.json(mix8)
  }),
  http.get(`${API}/:kind/:id/void/preview`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.previews.push(new URL(request.url).pathname + new URL(request.url).search)
    const answer = voidPreview()
    return isRefusal(answer) ? failure(answer.status, answer.code, answer.details) : HttpResponse.json(answer)
  }),
  http.post(`${API}/:kind/:id/void/imported`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.voidPaths.push(new URL(request.url).pathname)
    seen?.importedVoids.push((await request.json()) as VoidImportedDto)
    const refused = voidWrite()
    return refused ? failure(refused.status, refused.code, refused.details) : new HttpResponse(null, { status: 204 })
  }),
  http.post(`${API}/:kind/:id/void`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen?.voidPaths.push(new URL(request.url).pathname)
    seen?.voids.push((await request.json()) as VoidHoldingDto)
    const refused = voidWrite()
    return refused ? failure(refused.status, refused.code, refused.details) : HttpResponse.json([])
  }),
]
