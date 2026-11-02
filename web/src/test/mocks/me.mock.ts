import { http, HttpResponse } from 'msw'

import type { ErrorCode, MeDto, MyProfileCreatedDto, MyProfileDto } from 'src/api/model'

const ME_URL = 'http://localhost/api/me'
const PROFILE_URL = `${ME_URL}/profile`
const MARKETING_URL = `${ME_URL}/consents/marketing`

// Mirrors the api seed: test-customer's profile at jih (design §4 table, seed profile c2000000-…-101).
export const customerProfile: MyProfileDto = {
  id: 'c2000000-0000-4000-8000-000000000101',
  customerNumber: '100001',
  firstName: 'Jana',
  lastName: 'Nováková',
  email: 'test-customer@example.com',
  phone: '+420604123456',
  language: 'cs',
  marketingConsent: false,
  preferredPickMode: null,
  documentStatuses: [],
  reminderEmails: true,
  reminderLeadHours: 24,
}

export const customerMe: MeDto = {
  account: {
    id: 'a0000000-0000-4000-8000-000000000101',
    email: 'test-customer@example.com',
    emailVerified: true,
    firstName: 'Test',
    lastName: 'Customer',
  },
  profile: customerProfile,
  claimableProfile: false,
  staff: null,
  platformAdmin: false,
  support: null,
  twoFactor: false,
}

export const newcomerMe: MeDto = {
  ...customerMe,
  account: { ...customerMe.account, firstName: 'Klára', lastName: 'Dvořáková' },
  profile: null,
}

export const staffMe = (role: 'reception' | 'centre_admin', twoFactor = true): MeDto => ({
  ...customerMe,
  account: { ...customerMe.account, firstName: 'Martin', lastName: 'Svoboda' },
  profile: null,
  staff: { staffMemberId: 'd0000000-0000-4000-8000-000000000203', role, canRefund: true, canExport: true },
  twoFactor,
})

// Platform support at the centre with an active grant (XC-20): no staff membership, no customer profile.
export const supportMe: MeDto = {
  ...customerMe,
  account: { ...customerMe.account, firstName: 'Lukáš', lastName: 'Horák', email: 'lukas.horak@bookthesport.test' },
  profile: null,
  platformAdmin: true,
  twoFactor: true,
  support: { grantId: 'c5000000-0000-4000-8000-000000000002', validUntil: '2026-11-01T13:00:00.000Z' },
}

// A platform admin on a centre host with no staff role and no grant here (XC-20): the customer screens, no customer data.
export const platformAdminMe: MeDto = { ...supportMe, support: null }

const isAuthorized = (request: Request) => request.headers.get('Authorization') === 'Bearer test-access-token'
const unauthorized = () => new HttpResponse(null, { status: 401 })

const errorResponse = (statusCode: number, code: ErrorCode) =>
  HttpResponse.json({ statusCode, code, message: code }, { status: statusCode })

/** GET /me answers `me` (re-read on every call, so a test may change it between requests). */
export const meHandler = (me: () => MeDto) =>
  http.get(ME_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(me()) : unauthorized()))

/** GET /me refuses, as the api does for a customer before a centre opens (503) or for anything else. */
export const meFailsHandler = (status: number, code: ErrorCode, onCall: () => void = () => undefined) =>
  http.get(ME_URL, () => {
    onCall()
    return errorResponse(status, code)
  })

export const RENEWED_ACCESS_TOKEN = 'renewed-access-token'

/** GET /me once the api no longer accepts the session: 401 to every token but a renewed one; records each header. */
export const staleSessionMeHandler = (me: () => MeDto, authorizations: (string | null)[] = []) =>
  http.get(ME_URL, ({ request }) => {
    const authorization = request.headers.get('Authorization')
    authorizations.push(authorization)
    return authorization === `Bearer ${RENEWED_ACCESS_TOKEN}` ? HttpResponse.json(me()) : unauthorized()
  })

/** POST /me/profile hands the body to `onBody` and answers the created profile. */
export const createProfileHandler = (
  onBody: (body: unknown) => void,
  result: Pick<MyProfileCreatedDto, 'claimed' | 'deskProfileHint'> = { claimed: false, deskProfileHint: false },
) =>
  http.post(PROFILE_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody(await request.json())
    return HttpResponse.json<MyProfileCreatedDto>({ ...customerProfile, ...result }, { status: 201 })
  })

/** Holds a request until the test calls `open` — a slow api, for what the screen shows meanwhile. */
type Hold = () => Promise<void>

/** PATCH /me/profile hands the body to `onBody` and answers the profile with it applied (after `hold`). */
export const updateProfileHandler = (onBody: (body: Partial<MyProfileDto>) => void, hold?: Hold) =>
  http.patch(PROFILE_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as Partial<MyProfileDto>
    onBody(body)
    await hold?.()
    return HttpResponse.json<MyProfileDto>({ ...customerProfile, ...body })
  })

/** PUT /me/consents/marketing hands the body to `onBody` (and answers after `hold`). */
export const marketingHandler = (onBody: (body: unknown) => void, hold?: Hold) =>
  http.put(MARKETING_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    onBody(await request.json())
    await hold?.()
    return new HttpResponse(null, { status: 204 })
  })

export const createProfileFailsHandler = (code: ErrorCode) => http.post(PROFILE_URL, () => errorResponse(400, code))
export const marketingFailsHandler = http.put(MARKETING_URL, () => errorResponse(500, 'INTERNAL'))
export const updateProfileFailsHandler = (code: ErrorCode) => http.patch(PROFILE_URL, () => errorResponse(400, code))
