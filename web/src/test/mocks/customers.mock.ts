import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type { CustomerHitDto, CustomerSearchResultDto, ErrorCode, WalkInCustomerDto } from 'src/api/model'

const SEARCH_URL = 'http://localhost/api/customers/search'
const WALK_IN_URL = 'http://localhost/api/customers/walk-in'

export const hit = (id: string, fields: Partial<CustomerHitDto>): CustomerHitDto => ({
  id: `c0000000-0000-4000-8000-000000000${id}`,
  customerNumber: id,
  firstName: 'Jana',
  lastName: 'Nováková',
  phoneE164: null,
  email: null,
  hasAccount: true,
  matchedBy: 'name',
  exact: false,
  groups: [],
  owedMinor: 0,
  nextBooking: null,
  standing: null,
  ...fields,
})

// Mirrors screen-reception-customer-search ("nová"): a student with a debt and a booking today, a booking tomorrow,
// a member, a blocked profile.
export const janaHit = hit('317', {
  phoneE164: '+420604123456',
  email: 'jana.novakova@email.cz',
  owedMinor: 18500,
  nextBooking: { date: '2026-10-30', startMinute: 1080, activityName: 'Squash', resourceName: 'Kurt 2' },
  groups: [
    { groupId: 'g1', name: 'Student', joinRule: 'desk_verified', validUntil: '2027-09-30' },
    { groupId: 'g2', name: 'Členové', joinRule: 'manual', validUntil: null },
  ],
})
export const novaHits: CustomerHitDto[] = [
  janaHit,
  hit('318', {
    firstName: 'Kateřina',
    phoneE164: '+420731555210',
    nextBooking: { date: '2026-10-31', startMinute: 420, activityName: 'Squash', resourceName: 'Kurt 1' },
  }),
  hit('1482', { firstName: 'Petr', lastName: 'Novák', phoneE164: '+420777908112', hasAccount: false }),
  hit('320', { firstName: 'Tereza', lastName: 'Nováčková', phoneE164: '+420602314870', standing: 'blocked' }),
]

export const noHits = (): CustomerSearchResultDto => ({ total: 0, items: [] })

/** POST /customers/search answers `result(q)` (it may hold the answer back) and hands every query to `onQuery`. */
export const searchHandler = (
  result: (q: string) => CustomerSearchResultDto | Promise<CustomerSearchResultDto> = () => ({
    total: novaHits.length,
    items: novaHits,
  }),
  onQuery: (q: string) => void = () => undefined,
) =>
  http.post(SEARCH_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const { q } = (await request.json()) as { q: string }
    onQuery(q)
    return HttpResponse.json<CustomerSearchResultDto>(await result(q))
  })

export const searchFailsHandler = () => http.post(SEARCH_URL, () => failure(500, 'INTERNAL'))

/** POST /customers/walk-in hands the body to `onBody` and answers the new desk profile. */
export const walkInHandler = (onBody: (body: Record<string, unknown>) => void) =>
  http.post(WALK_IN_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as Record<string, unknown>
    onBody(body)
    return HttpResponse.json<WalkInCustomerDto>(
      {
        id: 'c0000000-0000-4000-8000-000000000999',
        customerNumber: '999',
        firstName: String(body.firstName),
        lastName: String(body.lastName),
        phone: String(body.phone),
        email: null,
      },
      { status: 201 },
    )
  })

export const walkInFailsHandler = (status: number, code: ErrorCode) =>
  http.post(WALK_IN_URL, () => failure(status, code))
