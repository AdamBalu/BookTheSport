import { http, HttpResponse } from 'msw'

import type { ErrorCode, StaffMemberDto, StaffMemberPage } from 'src/api/model'

const STAFF_URL = 'http://localhost/api/staff'
const MEMBER_URL = `${STAFF_URL}/:staffMemberId`
const INVITATION_URL = `${MEMBER_URL}/invitation`
const TWO_FACTOR_RESET_URL = `${MEMBER_URL}/two-factor-reset`

// A member with a login: an erased account's e-mail is null, and these fixtures all have one.
type MemberWithLogin = StaffMemberDto & { email: string }

const member = (id: string, fields: Partial<MemberWithLogin>): MemberWithLogin => ({
  id: `d0000000-0000-4000-8000-000000000${id}`,
  firstName: null,
  lastName: null,
  email: `${id}@sportcentrumjih.cz`,
  accountErased: false,
  role: 'reception',
  canRefund: false,
  canExport: false,
  twoFactorActive: true,
  lastSignInAt: null,
  invitationSentAt: '2026-10-20T09:00:00.000Z',
  deactivatedAt: null,
  ...fields,
})

// Mirrors screen-admin-staff: an admin, reception with extra permissions, a pending invitee, a deactivated member.
export const adminMember = member('203', {
  firstName: 'Martin',
  lastName: 'Svoboda',
  email: 'martin@sportcentrumjih.cz',
  role: 'centre_admin',
  canRefund: true,
  canExport: true,
  lastSignInAt: '2026-10-27T15:03:00.000Z',
})
export const refundMember = member('202', {
  firstName: 'Lenka',
  lastName: 'Dvořáková',
  email: 'lenka@sportcentrumjih.cz',
  canRefund: true,
  canExport: true,
  lastSignInAt: '2026-10-26T07:55:00.000Z',
})
export const pendingMember = member('204', {
  email: 'tereza@sportcentrumjih.cz',
  twoFactorActive: false,
  invitationSentAt: '2026-10-28T10:00:00.000Z',
})
const deactivatedMember = member('205', {
  firstName: 'Jakub',
  lastName: 'Horák',
  email: 'jakub@sportcentrumjih.cz',
  deactivatedAt: '2026-10-25T10:00:00.000Z',
  lastSignInAt: '2026-10-24T16:03:00.000Z',
})
// G-D5: a member whose login is gone: no e-mail, no name.
export const erasedMember: StaffMemberDto = {
  ...member('206', { deactivatedAt: '2026-10-25T10:00:00.000Z', canExport: true }),
  email: null,
  accountErased: true,
}
const staffMembers = [refundMember, adminMember, deactivatedMember, pendingMember]

const isAuthorized = (request: Request) => request.headers.get('Authorization') === 'Bearer test-access-token'
const unauthorized = () => new HttpResponse(null, { status: 401 })
const failure = (statusCode: number, code: ErrorCode) =>
  HttpResponse.json({ statusCode, code, message: code }, { status: statusCode })

/** GET /staff answers the members; `total` may exceed them (a centre larger than one page). */
export const staffListHandler = (members: () => StaffMemberDto[] = () => staffMembers, total?: number) =>
  http.get(STAFF_URL, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const data = members()
    return HttpResponse.json<StaffMemberPage>({
      data,
      pageSize: 200,
      pageNumber: 0,
      pageCount: 1,
      total: total ?? data.length,
    })
  })

/** GET /staff fails while `fails()` says so, then answers the default list. */
export const staffListFailsThenHandler = (fails: () => boolean) =>
  http.get(STAFF_URL, ({ request }) => {
    if (fails()) return failure(500, 'INTERNAL')
    if (!isAuthorized(request)) return unauthorized()
    return HttpResponse.json<StaffMemberPage>({
      data: staffMembers,
      pageSize: 200,
      pageNumber: 0,
      pageCount: 1,
      total: staffMembers.length,
    })
  })

/** POST /staff hands the body to `onBody`; `mailed: false` answers like a failed setup e-mail. */
export const inviteHandler = (onBody: (body: unknown) => void, mailed = true) =>
  http.post(STAFF_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as Pick<MemberWithLogin, 'email' | 'role' | 'canRefund' | 'canExport'>
    onBody(body)
    return HttpResponse.json<StaffMemberDto>(
      member('206', { ...body, twoFactorActive: false, invitationSentAt: mailed ? '2026-10-29T10:00:00.000Z' : null }),
      { status: 201 },
    )
  })

/** POST /staff/:id/two-factor-reset hands the id to `onReset`. */
export const resetTwoFactorHandler = (onReset: (id: string) => void) =>
  http.post(TWO_FACTOR_RESET_URL, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onReset(String(params.staffMemberId))
    return new HttpResponse(null, { status: 204 })
  })

export const resetTwoFactorFailsHandler = (status: number, code: ErrorCode) =>
  http.post(TWO_FACTOR_RESET_URL, () => failure(status, code))

/** PATCH /staff/:id hands the id and body to `onPatch`. */
export const updateHandler = (onPatch: (id: string, body: unknown) => void) =>
  http.patch(MEMBER_URL, async ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body: unknown = await request.json()
    onPatch(String(params.staffMemberId), body)
    return HttpResponse.json<StaffMemberDto>(adminMember)
  })

export const resendHandler = (onResend: (id: string) => void) =>
  http.post(INVITATION_URL, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    onResend(String(params.staffMemberId))
    return new HttpResponse(null, { status: 204 })
  })

export const inviteFailsHandler = (status: number, code: ErrorCode) => http.post(STAFF_URL, () => failure(status, code))
export const updateFailsHandler = (status: number, code: ErrorCode) =>
  http.patch(MEMBER_URL, () => failure(status, code))
export const resendFailsHandler = (status: number, code: ErrorCode) =>
  http.post(INVITATION_URL, () => failure(status, code))
