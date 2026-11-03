import { http, HttpResponse } from 'msw'

import { isAuthorized, unauthorized } from './respond'

import type {
  HoldingMembershipDto,
  HoldingPassDto,
  HoldingsDto,
  HoldingVoucherDto,
  MyShopProductDto,
  ProductDatesDto,
  ShopProductDto,
} from 'src/api/model'

const API = 'http://localhost/api'

export const MIX_ID = 'ab100000-0000-4000-8000-000000000001'

export const passOf = (change: Partial<HoldingPassDto> = {}): HoldingPassDto => ({
  id: 'ab200000-0000-4000-8000-000000000001',
  name: 'Mix 8',
  validFrom: '2026-09-22',
  validUntil: '2027-03-21',
  state: 'usable',
  fromMembership: false,
  refundable: true,
  importedVoidable: false,
  allowances: [
    {
      id: 'ab300000-0000-4000-8000-000000000001',
      activityId: 'ca7a0000-0000-4000-8000-000000010001',
      activityName: 'Squash',
      bookable: true,
      usesGranted: 5,
      remaining: 3,
      minutesPerUse: 60,
    },
    {
      id: 'ab300000-0000-4000-8000-000000000002',
      activityId: 'ca7a0000-0000-4000-8000-000000010004',
      activityName: 'Tenis',
      bookable: true,
      usesGranted: 2,
      remaining: 2,
      minutesPerUse: 60,
    },
  ],
  ...change,
})

export const membershipOf = (change: Partial<HoldingMembershipDto> = {}): HoldingMembershipDto => ({
  id: 'ab400000-0000-4000-8000-000000000001',
  name: 'Členství roční',
  periodMonths: 12,
  startsOn: '2025-11-09',
  endsOn: '2099-11-08',
  importedVoidable: false,
  state: 'active',
  groupName: 'Členové',
  horizonDays: 21,
  freeMinutes: 120,
  renewProductId: 'ab100000-0000-4000-8000-000000000011',
  ...change,
})

export const voucherOf = (change: Partial<HoldingVoucherDto> = {}): HoldingVoucherDto => ({
  id: 'ab500000-0000-4000-8000-000000000001',
  name: 'Poukaz 1 000 Kč',
  last4: '3F7K',
  faceValueMinor: 100000,
  remainingMinor: 80000,
  validUntil: '2027-03-31',
  state: 'usable',
  hasPdf: true,
  ...change,
})

export const productOf = (change: Partial<MyShopProductDto> = {}): MyShopProductDto => ({
  id: MIX_ID,
  kind: 'pass',
  name: 'Mix 8',
  priceMinor: 180000,
  validityMonths: 6,
  validUntilDate: null,
  periodMonths: null,
  items: [
    { activityId: 'a1', activityName: 'Squash', uses: 5, minutesPerUse: 60 },
    { activityId: 'a2', activityName: 'Tenis', uses: 3, minutesPerUse: 60 },
  ],
  grantsGroupName: null,
  horizonDays: null,
  freeMinutes: null,
  voucherValueMinor: null,
  startChoice: null,
  renewsMembershipId: null,
  startsOnIfBought: null,
  endsOnIfBought: null,
  creditDrawMinor: 0,
  gatewayOffered: true,
  ...change,
})

export const holdingsHandler = (holdings: Partial<HoldingsDto> | Response) =>
  http.get(`${API}/me/holdings`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    if (holdings instanceof Response) return holdings
    return HttpResponse.json({ passes: [], memberships: [], vouchers: [], ...holdings })
  })

export const shopHandler = (products: MyShopProductDto[]) =>
  http.get(`${API}/me/products`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(products) : unauthorized(),
  )

/** GET .../products/:productId/dates, online or at the desk: the answer, and the days it was asked about. */
export const datesHandler = (answer: (validFrom: string) => ProductDatesDto, asked: string[] = []) =>
  http.get(`${API}/*/products/:productId/dates`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const validFrom = new URL(request.url).searchParams.get('validFrom') ?? ''
    asked.push(validFrom)
    return HttpResponse.json(answer(validFrom))
  })

export const deskShopHandler = (products: ShopProductDto[]) =>
  http.get(`${API}/me/products/at-desk`, ({ request }) =>
    isAuthorized(request) ? HttpResponse.json(products) : unauthorized(),
  )

/** POST /me/product-orders: each answer in turn, the last one repeating; the bodies as they came. */
export const productOrderHandler = (answers: (() => Response)[], bodies: unknown[] = []) =>
  http.post(`${API}/me/product-orders`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const answer = answers[Math.min(bodies.length, answers.length - 1)]
    bodies.push(await request.json())
    return answer ? answer() : new HttpResponse(null, { status: 500 })
  })

export const ENTRY_TOKEN = 'entry-token-of-the-customer'

/** POST /me/entry-code: each answer in turn, the last one repeating; counts what it was asked. */
export const entryCodeHandler = (
  answers: (() => Response)[] = [() => HttpResponse.json({ token: ENTRY_TOKEN })],
  onRequest: () => void = () => undefined,
) => {
  let call = 0
  return http.post(`${API}/me/entry-code`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onRequest()
    const answer = answers[Math.min(call, answers.length - 1)]
    call += 1
    return answer?.() ?? unauthorized()
  })
}
