import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  CustomerBlockDto,
  CustomerCardDto,
  CustomerContactDto,
  CustomerNoteDto,
  ErrorCode,
  GrantedMembershipDto,
  StaffRole,
  UpdateCustomerContactDto,
} from 'src/api/model'

const CUSTOMERS_URL = 'http://localhost/api/customers'

export const EVA_ID = 'c2000000-0000-4000-8000-000000000203'
const STUDENTI_ID = '9c1c0000-0000-4000-8000-000000010001'
const SENIORS_ID = '9c1c0000-0000-4000-8000-000000010004'

// Mirrors the customers seed (§10.1): Eva Svobodová at jih, a desk profile with Studenti until the year's end and
// Členové for good, the 150 Kč late-cancel fee, two upcoming bookings, BKG-7 limited (2 of 2), one staff note.
export const evaCard = (role: StaffRole = 'reception', fields: Partial<CustomerCardDto> = {}): CustomerCardDto => ({
  id: EVA_ID,
  anonymisedAt: null,
  customerNumber: '100172',
  customerSince: '2025-05-14',
  importedAt: null,
  firstName: 'Eva',
  lastName: 'Svobodová',
  phoneE164: '+420605987654',
  email: null,
  language: 'cs',
  hasAccount: false,
  trustedPayLater: false,
  blocked: null,
  groups: [
    {
      id: 3,
      groupId: STUDENTI_ID,
      groupName: 'Studenti',
      joinRule: 'desk_verified',
      source: 'desk_verified',
      validFrom: '2026-09-01',
      validUntil: '2026-12-31',
      grantedByName: 'Petra Kovářová',
      grantedAt: '2026-09-12T08:41:33.651Z',
      revocable: true,
      revokedAt: null,
    },
    {
      id: 5,
      groupId: '9c1c0000-0000-4000-8000-000000010002',
      groupName: 'Členové',
      joinRule: 'manual',
      source: 'manual',
      validFrom: '2026-03-01',
      validUntil: null,
      grantedByName: 'Martin Svoboda',
      grantedAt: '2026-03-01T09:00:00.000Z',
      revocable: role === 'centre_admin',
      revokedAt: null,
    },
  ],
  grantableGroups: [
    {
      groupId: STUDENTI_ID,
      name: 'Studenti',
      joinRule: 'desk_verified',
      validity: { kind: 'document', untilDate: null, untilMmdd: null, months: null },
    },
    {
      groupId: SENIORS_ID,
      name: 'Senioři 65+',
      joinRule: 'desk_verified',
      validity: { kind: 'permanent', untilDate: null, untilMmdd: null, months: null },
    },
  ],
  debt: {
    owedMinor: 15000,
    items: [
      {
        orderId: 'cb100000-0000-4000-8000-000000000105',
        bookingId: 'cb000000-0000-4000-8000-000000000105',
        kind: 'cancellation_fee',
        amountMinor: 15000,
        outstandingMinor: 15000,
        dueAt: '2026-09-30T11:00:00.000Z',
        booking: {
          date: '2026-09-30',
          startMinute: 1080,
          activityName: 'Squash',
          resourceName: 'Kurt 6',
          payLater: true,
        },
        feeRateBp: 7500,
        label: null,
      },
    ],
  },
  limit: {
    enabled: true,
    count: 2,
    periodDays: 90,
    depositMinor: 100000,
    strikes: 2,
    lateCancels: 2,
    noShows: 0,
    limited: true,
    liftedAt: null,
  },
  topUpRule: null,
  bookings: {
    upcoming: [
      {
        id: 'cb000000-0000-4000-8000-000000000101',
        date: '2026-10-30',
        startMinute: 1080,
        endMinute: 1140,
        minutes: 60,
        activityName: 'Squash',
        resourceName: 'Kurt 2',
        status: 'confirmed_unpaid',
        payment: { state: 'unpaid', payLater: true, outstandingMinor: 37000 },
        feeMinor: null,
      },
      {
        id: 'cb000000-0000-4000-8000-000000000103',
        date: '2026-11-02',
        startMinute: 1080,
        endMinute: 1140,
        minutes: 60,
        activityName: 'Squash',
        resourceName: 'Kurt 1',
        status: 'confirmed_paid',
        payment: { state: 'paid', payLater: false, outstandingMinor: 0 },
        feeMinor: null,
      },
    ],
    historyCount: 46,
  },
  duplicates: [],
  notes: [
    {
      id: 'c4000000-0000-4000-8000-000000000001',
      text: 'Preferuje kurt 6',
      authorName: 'Petra Kovářová',
      createdAt: '2026-10-02T14:41:11.994Z',
      deletable: true,
    },
  ],
  noteCount: 1,
  viewer: { support: false, role },
  ...fields,
})

const cardUrl = (id: string) => `${CUSTOMERS_URL}/${id}/card`

/** GET /customers/:id/card answers `card()` (re-read on every call, so a test may change it between requests). */
export const cardHandler = (card: () => CustomerCardDto, onRead: () => void = () => undefined) =>
  http.get(cardUrl(':customerId'), ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    const answer = card()
    if (params.customerId !== answer.id) return failure(404, 'NOT_FOUND')
    onRead()
    return HttpResponse.json<CustomerCardDto>(answer)
  })

export const cardFailsHandler = (status: number, code: ErrorCode, details?: string[]) =>
  http.get(cardUrl(':customerId'), ({ request, params }) =>
    params.customerId === EVA_ID && isAuthorized(request) ? failure(status, code, details) : undefined,
  )

/** POST /customers/:id/notes hands the body to `onBody` and answers the new note. */
export const createNoteHandler = (onBody: (body: { text: string }) => void) =>
  http.post(`${CUSTOMERS_URL}/:customerId/notes`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as { text: string }
    onBody(body)
    return HttpResponse.json<CustomerNoteDto>(
      {
        id: 'c4000000-0000-4000-8000-000000000099',
        text: body.text,
        authorName: 'Martin Svoboda',
        createdAt: '2026-10-30T10:00:00.000Z',
        deletable: true,
      },
      { status: 201 },
    )
  })

export const createNoteFailsHandler = (code: ErrorCode) =>
  http.post(`${CUSTOMERS_URL}/:customerId/notes`, () => failure(409, code))

/** PUT /customers/:id/block hands the body to `onBody` and answers the block. */
export const blockHandler = (onBody: (body: { reason: string }) => void) =>
  http.put(`${CUSTOMERS_URL}/:customerId/block`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as { reason: string }
    onBody(body)
    return HttpResponse.json<CustomerBlockDto>({
      since: '2026-10-30T10:00:00.000Z',
      reason: body.reason,
      byName: 'Martin Svoboda',
    })
  })

/** DELETE /customers/:id/block records the call. */
export const unblockHandler = (onCall: () => void) =>
  http.delete(`${CUSTOMERS_URL}/:customerId/block`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall()
    return new HttpResponse(null, { status: 204 })
  })

/** POST /customers/:id/group-memberships hands the body to `onBody`: Studenti renews Eva's row, another group is new. */
export const grantHandler = (onBody: (body: { groupId: string; validUntil?: string }) => void) =>
  http.post(`${CUSTOMERS_URL}/:customerId/group-memberships`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as { groupId: string; validUntil?: string }
    onBody(body)
    const card = evaCard()
    const [studenti] = card.groups
    const group = card.grantableGroups.find((candidate) => candidate.groupId === body.groupId)
    if (!studenti || !group) return failure(404, 'NOT_FOUND')
    const renewed = body.groupId === STUDENTI_ID
    return HttpResponse.json<GrantedMembershipDto>(
      { ...studenti, groupId: group.groupId, groupName: group.name, validUntil: body.validUntil ?? null, renewed },
      { status: renewed ? 200 : 201 },
    )
  })

/** POST /customers/:id/booking-limit/lift records the call. */
export const liftHandler = (onCall: () => void) =>
  http.post(`${CUSTOMERS_URL}/:customerId/booking-limit/lift`, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onCall()
    return HttpResponse.json({ ...evaCard().limit, strikes: 0, limited: false, liftedAt: '2026-10-30T10:00:00.000Z' })
  })

/** PATCH /customers/:id hands the body to `onBody` and answers the contact with it applied. */
export const contactHandler = (onBody: (body: UpdateCustomerContactDto) => void) =>
  http.patch(`${CUSTOMERS_URL}/:customerId`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as UpdateCustomerContactDto
    onBody(body)
    const card = evaCard()
    return HttpResponse.json<CustomerContactDto>({
      id: card.id,
      firstName: body.firstName ?? card.firstName,
      lastName: body.lastName ?? card.lastName,
      phoneE164: card.phoneE164,
      email: body.email ?? card.email,
    })
  })

export const contactFailsHandler = (status: number, code: ErrorCode) =>
  http.patch(`${CUSTOMERS_URL}/:customerId`, () => failure(status, code))
