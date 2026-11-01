import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CreateDiscountCodeDto,
  CreateProductDto,
  DiscountCodeDto,
  ErrorCode,
  ProductDto,
  ReplaceProductItemsDto,
  UpdateDiscountCodeDto,
  UpdateProductDto,
} from 'src/api/model'

const API = 'http://localhost/api'
const PRODUCTS_URL = `${API}/products`
const PRODUCT_URL = `${PRODUCTS_URL}/:productId`
const CODES_URL = `${API}/discount-codes`
const CODE_URL = `${CODES_URL}/:discountCodeId`
const ARCHIVED_AT = '2026-10-20T10:00:00.000Z'

const product = (n: number, name: string, fields: Partial<ProductDto>): ProductDto => ({
  id: `b0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  kind: 'pass',
  status: 'active',
  name,
  priceMinor: 100_000,
  vatRateBp: 1200,
  soldOnline: true,
  soldAtDesk: true,
  soldCount: 0,
  validityMonths: null,
  validUntilDate: null,
  periodMonths: null,
  grantsGroupId: null,
  horizonDays: null,
  freeTimeActivityId: null,
  freeMinutesPerPeriod: null,
  voucherValueMinor: null,
  startChoice: false,
  startChoiceDays: 90,
  items: [],
  ...fields,
})

const item = (activityId: string, activityName: string, uses: number) => ({
  activityId,
  activityName,
  uses,
  minutesPerUse: 60,
})

const SQUASH_ID = 'ca7a0000-0000-4000-8000-000000010001'
const SAUNA_ID = 'ca7a0000-0000-4000-8000-000000010009'
const GROUP_ID = 'c9000000-0000-4000-8000-000000000006'

export const mix8 = product(1, 'Mix 8', {
  priceMinor: 320_000,
  soldCount: 41,
  validityMonths: 6,
  items: [item(SQUASH_ID, 'Squash', 5), item(SAUNA_ID, 'Sauna', 1)],
})
const squash10 = product(2, 'Squash 10×', {
  priceMinor: 290_000,
  validityMonths: 6,
  items: [item(SQUASH_ID, 'Squash', 10)],
})
const padelDesk = product(3, 'Padel ráno 8×', {
  priceMinor: 240_000,
  soldOnline: false,
  validityMonths: 3,
  items: [item(SQUASH_ID, 'Padel', 8)],
})
const winter5 = product(4, 'Zima 5×', {
  status: 'archived',
  soldCount: 12,
  items: [item(SQUASH_ID, 'Squash', 5)],
})
export const yearly = product(10, 'Členství roční', {
  kind: 'membership',
  priceMinor: 480_000,
  soldCount: 148,
  periodMonths: 12,
  grantsGroupId: GROUP_ID,
  horizonDays: 21,
  freeTimeActivityId: SQUASH_ID,
  freeMinutesPerPeriod: 120,
})
const voucher1000 = product(20, 'Poukaz 1 000 Kč', {
  kind: 'gift_voucher',
  priceMinor: 100_000,
  voucherValueMinor: 100_000,
  startChoice: false,
  startChoiceDays: 90,
  vatRateBp: 0,
  soldCount: 23,
  validityMonths: 12,
})

const code = (n: number, text: string, fields: Partial<DiscountCodeDto>): DiscountCodeDto => ({
  id: `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  code: text,
  kind: 'percent',
  value: 1000,
  activityId: null,
  activityName: null,
  validFrom: null,
  validTo: null,
  maxUses: null,
  usedCount: 0,
  maxUsesPerCustomer: null,
  archivedAt: null,
  ...fields,
})

export const leto = code(1, 'LETO-4HN8R2WK6Y1C', { activityId: SQUASH_ID, activityName: 'Squash', usedCount: 12 })
export const jaro = code(2, 'JARO20-7KQ4M2XP9T3H', {
  value: 2000,
  activityName: 'Badminton',
  validFrom: '2027-03-01',
  validTo: '2027-03-31',
  maxUses: 50,
  usedCount: 49,
})
const zima = code(3, 'ZIMA-8PG3D5YQ2N7J', { archivedAt: ARCHIVED_AT, usedCount: 31 })

type Failure = { status: number; code: ErrorCode; details?: string[] }

// The admin's products and codes, as the api keeps them: a test reads `writes`, answers the next write with `fail.next`
// and fails the list reads with `fail.reads`.
export const productsStore = (
  seed: ProductDto[] = [mix8, squash10, padelDesk, winter5, yearly, voucher1000],
  codeSeed: DiscountCodeDto[] = [leto, jaro, zima],
) => {
  const products = seed.map((row) => ({ ...row }))
  const codes = codeSeed.map((row) => ({ ...row }))
  const calls: { method: string; path: string; body: unknown; authorized: boolean }[] = []
  const fail: { next?: Failure; reads: number; holdReads?: Promise<unknown> } = { reads: 0 }

  const write = async (request: Request, apply: (body: unknown) => object | undefined, status = 200) => {
    if (!isAuthorized(request)) return unauthorized()
    const body: unknown = await request.json().catch(() => null)
    calls.push({ method: request.method, path: new URL(request.url).pathname, body, authorized: true })
    if (fail.next) {
      const { status: failStatus, code: failCode, details } = fail.next
      fail.next = undefined
      return failure(failStatus, failCode, details)
    }
    const result = apply(body)
    return result ? HttpResponse.json(result, { status }) : failure(404, 'NOT_FOUND')
  }
  const list = async (request: Request, rows: () => object[]) => {
    if (!isAuthorized(request)) return unauthorized()
    await fail.holdReads
    if (fail.reads > 0) {
      fail.reads -= 1
      return failure(500, 'INTERNAL')
    }
    return HttpResponse.json(rows())
  }
  const productById = (id: unknown) => products.find((row) => row.id === id)
  const codeById = (id: unknown) => codes.find((row) => row.id === id)
  const merged = <R extends object>(row: R | undefined, fields: object) =>
    row ? Object.assign(row, fields) : undefined

  const handlers = [
    http.get(PRODUCTS_URL, ({ request }) =>
      list(request, () => products.filter((row) => row.kind === new URL(request.url).searchParams.get('kind'))),
    ),
    http.post(PRODUCTS_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const { items = [], ...fields } = body as CreateProductDto
          const created = product(50 + products.length, fields.name, {
            ...(fields as Partial<ProductDto>),
            items: items.map((row) => item(row.activityId, row.activityId, row.uses)),
          })
          products.push(created)
          return created
        },
        201,
      ),
    ),
    http.patch(PRODUCT_URL, ({ request, params }) =>
      write(request, (body) => merged(productById(params.productId), body as UpdateProductDto)),
    ),
    http.put(`${PRODUCT_URL}/items`, ({ request, params }) =>
      write(request, (body) =>
        merged(productById(params.productId), {
          items: (body as ReplaceProductItemsDto).items.map((row) => item(row.activityId, row.activityId, row.uses)),
        }),
      ),
    ),
    http.post(`${PRODUCT_URL}/archive`, ({ request, params }) =>
      write(request, () => merged(productById(params.productId), { status: 'archived' })),
    ),
    http.post(`${PRODUCT_URL}/restore`, ({ request, params }) =>
      write(request, () => merged(productById(params.productId), { status: 'active' })),
    ),
    http.get(CODES_URL, ({ request }) => list(request, () => codes)),
    http.post(CODES_URL, ({ request }) =>
      write(
        request,
        (body) => {
          const { prefix, ...fields } = body as CreateDiscountCodeDto
          const created = code(50 + codes.length, `${prefix ? `${prefix}-` : ''}7KQ4M2XP9T3H`, fields)
          codes.push(created)
          return created
        },
        201,
      ),
    ),
    http.patch(CODE_URL, ({ request, params }) =>
      write(request, (body) => merged(codeById(params.discountCodeId), body as UpdateDiscountCodeDto)),
    ),
    http.post(`${CODE_URL}/archive`, ({ request, params }) =>
      write(request, () => merged(codeById(params.discountCodeId), { archivedAt: ARCHIVED_AT })),
    ),
  ]
  const writes = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.path === path).map((call) => call.body)
  return { products, codes, handlers, calls, writes, fail }
}
