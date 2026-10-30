import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader, platformAdminToken } from './auth.utils'
import { createSupportGrant, deleteSupportGrants, otherPlatformAdminId } from './support.utils'

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'

/** 401 without a token and with a garbage token: the floor for every `Access.*` route. */
export async function expectSignedIn(app: INestApplication, method: Method, url: string) {
  const server = app.getHttpServer()
  await request(server)[method](url).expect(401)
  await request(server)[method](url).set({ Authorization: 'Bearer garbage' }).expect(401)
}

/**
 * The floor of an `Access.optionalSignIn()` route (customer-booking ADR draft C): without a token it is not a 401 (a
 * guest), while a garbage, an expired or an empty Bearer token is a 401, never a silent downgrade to a guest.
 */
export async function expectOptionalSignIn(app: INestApplication, method: Method, url: string) {
  const server = app.getHttpServer()
  const guest = await request(server)[method](url)
  expect(guest.status).not.toBe(401)
  await request(server)[method](url).set({ Authorization: 'Bearer garbage' }).expect(401)
  await request(server)
    [method](url)
    .set(getAuthHeader('test-customer', { expired: true }))
    .expect(401)
  await request(server)[method](url).set({ Authorization: '' }).expect(401)
}

/**
 * The security matrix of an `Access.staff(minRole)` route at a jih url (seeded identities): 401 / 401, 404 for a
 * customer and for a platform admin (no membership here, XC-3 / XC-20), 403 TWO_FACTOR_REQUIRED for staff without
 * `otp`, and 403 FORBIDDEN for reception on a centre_admin route. Foreign-centre staff (404) need a second centre's
 * url: assert that in the spec.
 */
export async function expectStaffProtected(
  app: INestApplication,
  method: Method,
  url: string,
  { minRole }: { minRole: StaffRoleEnum },
) {
  const server = app.getHttpServer()
  await expectSignedIn(app, method, url)
  for (const identity of ['test-customer', 'test-platform-admin'] as const) {
    const res = await request(server)[method](url).set(getAuthHeader(identity))
    expect({ identity, status: res.status, code: res.body.code }).toEqual({ identity, status: 404, code: 'NOT_FOUND' })
  }
  const noOtp = await request(server)
    [method](url)
    .set(getAuthHeader('test-centre-admin', { twoFactor: false }))
  expect({ status: noOtp.status, code: noOtp.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
  if (minRole === StaffRoleEnum.CENTRE_ADMIN) {
    const reception = await request(server)[method](url).set(getAuthHeader('test-reception'))
    expect({ status: reception.status, code: reception.body.code }).toEqual({ status: 403, code: 'FORBIDDEN' })
  }
}

/**
 * XC-3, per record: a jih url naming another centre's row (an id, or an id in the body) answers the plain 404 to jih's
 * centre admin, the most privileged staff role, so neither a 403 nor a validation error can mask a leak. RLS hides the
 * row, so the lookup fails like an unknown id (P2025 or a service's own NOT_FOUND, hence any message).
 */
export async function expectForeignCentre404(app: INestApplication, method: Method, url: string, body?: object) {
  const call = request(app.getHttpServer())[method](url).set(getAuthHeader('test-centre-admin'))
  const res = await (body === undefined ? call : call.send(body))
  expect({ status: res.status, body: res.body }).toEqual({
    status: 404,
    body: { statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) },
  })
}

/**
 * XC-20 (customers design §12.1): a support read at a jih url. test-platform-admin (no membership at jih) gets the
 * unknown-route 404 with no grant, a pending, lapsed, expired, declined or revoked one, another platform admin's active
 * grant, or an active grant at another centre; 403 TWO_FACTOR_REQUIRED without `otp`; and through with an active grant
 * of its own here, whose answer is returned for the spec's own assertions. Leaves no grant behind.
 */
export async function expectSupportProtected(
  app: INestApplication,
  db: ExtendedPrismaClient,
  method: Method,
  url: string,
  body?: object,
): Promise<request.Response> {
  const call = (options: { twoFactor?: boolean } = {}) => {
    const req = request(app.getHttpServer())[method](url).set(platformAdminToken(options))
    return body === undefined ? req : req.send(body)
  }
  const expectUnknownRoute = async (grant: string) => {
    const res = await call()
    expect({ grant, status: res.status, code: res.body.code }).toEqual({ grant, status: 404, code: 'NOT_FOUND' })
  }
  try {
    await deleteSupportGrants(db)
    await expectUnknownRoute('none')
    for (const shape of ['pending', 'lapsed', 'expired', 'declined', 'revoked'] as const) {
      await createSupportGrant(db, shape)
      await expectUnknownRoute(shape)
      await deleteSupportGrants(db)
    }
    await createSupportGrant(db, 'active', { granteeAccountId: await otherPlatformAdminId(db) })
    await createSupportGrant(db, 'active', { centreId: CENTRE_IDS.sever })
    await expectUnknownRoute("another admin's, and one at sever")
    await createSupportGrant(db, 'active')
    const noOtp = await call({ twoFactor: false })
    expect({ status: noOtp.status, code: noOtp.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
    const res = await call()
    expect(res.status).toBeLessThan(300)
    return res
  } finally {
    await deleteSupportGrants(db)
  }
}
