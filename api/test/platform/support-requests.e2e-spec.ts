import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CENTRES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { SUPPORT_REQUESTS_PATH } from '../../src/platform/support/support-requests.controller'
import { SupportRequestModel, SupportRequestsMapper } from '../../src/platform/support/support-requests.mapper'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { freezeDate } from '../utils/clock.utils'
import { createSupportGrant, deleteSupportGrants, otherPlatformAdminId } from '../utils/support.utils'

const AT = '2026-11-04T09:00:00.000Z'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const later = (ms: number) => new Date(new Date(AT).getTime() + ms).toISOString()
const REASON = 'Zákaznice hlásí chybu v kartě'
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const requestUrl = (centreId: string) => `/${PLATFORM_TAG}/${CENTRES_PATH}/${centreId}/${SUPPORT_REQUESTS_PATH}`
const MINE = `/${PLATFORM_TAG}/${SUPPORT_REQUESTS_PATH}`
const JIH_CENTRE = { id: CENTRE_IDS.jih, slug: 'jih', name: 'Sportcentrum Jih' }

/**
 * Customers T7 (design §2.11, §4.1; XC-20): on the platform host a platform admin asks one centre for access to its
 * customer data, bound to their own account, at most one open request or active grant per centre; "Moje žádosti"
 * lists their own requests of the last 30 days. The host, role and 2FA matrix of every platform route is
 * `platform-access.e2e-spec.ts`'s.
 */
describe('SupportRequestsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let platformAccount: string

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    platformAccount = await accountIdOf(db, 'test-platform-admin')
  })

  afterEach(async () => {
    jest.useRealTimers()
    await db.auditLogEntry.deleteMany({ where: { entityType: 'SupportGrant' } })
    await deleteSupportGrants(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const asPlatform = (options: { twoFactor?: boolean } = {}) => ({ Host: platformHost, ...platformAdminToken(options) })
  const ask = (centreId: string, body: object = { reason: REASON }) =>
    api().post(requestUrl(centreId)).set(asPlatform()).send(body)

  describe(`[POST] ${requestUrl(':centreId')}`, () => {
    it('is the platform admin’s on the platform host only: 404 elsewhere or for staff, 403 without otp', async () => {
      const onCentreHost = await api()
        .post(requestUrl(CENTRE_IDS.jih))
        .set(platformAdminToken())
        .send({ reason: REASON })
      expect(onCentreHost.status).toBe(404)
      const staff = await api()
        .post(requestUrl(CENTRE_IDS.jih))
        .set({ Host: platformHost, ...getAuthHeader('test-centre-admin') })
        .send({ reason: REASON })
      expect(staff.status).toBe(404)
      const noOtp = await api()
        .post(requestUrl(CENTRE_IDS.jih))
        .set(asPlatform({ twoFactor: false }))
        .send({ reason: REASON })
      expect({ status: noOtp.status, code: noOtp.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
    })

    it('creates a pending request bound to the caller’s own account, audited as a platform change', async () => {
      freezeDate(AT)
      const res = await ask(CENTRE_IDS.jih, { reason: `  ${REASON}\n` })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 201,
        body: {
          id: expect.any(String),
          centre: JIH_CENTRE,
          state: 'pending',
          reason: REASON,
          requestedAt: AT,
          validUntil: null,
          centreUrl: 'http://jih.bookthesport.test',
        },
      })
      expect(
        await db.supportGrant.findUniqueOrThrow({
          where: { id: res.body.id },
          select: { centreId: true, granteeAccountId: true, approvedAt: true, grantedByStaffId: true, updatedBy: true },
        }),
      ).toEqual({
        centreId: CENTRE_IDS.jih,
        granteeAccountId: platformAccount,
        approvedAt: null,
        grantedByStaffId: null,
        updatedBy: platformAccount,
      })
      expect(
        await db.auditLogEntry.findMany({
          where: { entityType: 'SupportGrant' },
          select: {
            centreId: true,
            actorAccountId: true,
            actorKind: true,
            entityId: true,
            oldValues: true,
            newValues: true,
          },
        }),
      ).toEqual([
        {
          centreId: null,
          actorAccountId: platformAccount,
          actorKind: 'platform_admin',
          entityId: res.body.id,
          oldValues: null,
          newValues: { state: 'pending', validUntil: null },
        },
      ])
    })

    it('allows one open request or active grant per centre and admin (409 SUPPORT_REQUEST_OPEN)', async () => {
      await ask(CENTRE_IDS.jih).expect(201)
      const again = await ask(CENTRE_IDS.jih)
      expect({ status: again.status, body: again.body }).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'SUPPORT_REQUEST_OPEN',
          message: 'You already have an open request or an active access at this centre.',
        },
      })
      await deleteSupportGrants(db)
      await createSupportGrant(db, 'active')
      expect((await ask(CENTRE_IDS.jih)).body.code).toBe('SUPPORT_REQUEST_OPEN')
      // Another centre, and another admin's open request, do not count.
      await ask(CENTRE_IDS.sever).expect(201)
      await deleteSupportGrants(db)
      await createSupportGrant(db, 'pending', { granteeAccountId: await otherPlatformAdminId(db) })
      await ask(CENTRE_IDS.jih).expect(201)
    })

    it('allows a new request once the last one lapsed, expired, was declined or revoked', async () => {
      for (const shape of ['lapsed', 'expired', 'declined', 'revoked'] as const) {
        await createSupportGrant(db, shape)
        const res = await ask(CENTRE_IDS.jih)
        expect({ shape, status: res.status }).toEqual({ shape, status: 201 })
        await deleteSupportGrants(db)
      }
    })

    it('creates one request when two race', async () => {
      const statuses = (await Promise.all([ask(CENTRE_IDS.jih), ask(CENTRE_IDS.jih)])).map((res) => res.status).sort()
      expect(statuses).toEqual([201, 409])
      expect(await db.supportGrant.count()).toBe(1)
    })

    it('refuses a suspended centre with 409 CENTRE_SUSPENDED and an unknown one with 404', async () => {
      const suspended = await ask(CENTRE_IDS.zapad)
      expect({ status: suspended.status, body: suspended.body }).toEqual({
        status: 409,
        body: { statusCode: 409, code: 'CENTRE_SUSPENDED', message: 'This centre is suspended.' },
      })
      const unknown = await ask(UNKNOWN_ID)
      expect({ status: unknown.status, code: unknown.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      const malformed = await ask('not-a-uuid')
      expect(malformed.status).toBe(400)
      expect(await db.supportGrant.count()).toBe(0)
    })

    it('takes a 10–300 character plain reason and nothing else', async () => {
      // ❤️ is two code points: as the reason's CHECK counts them, never a raw 23514.
      const hearts = '❤️'.repeat(300)
      for (const reason of [
        'Krátký',
        ' '.repeat(12),
        'x'.repeat(301),
        hearts,
        'Chyba\u0000 v kartě zákaznice',
        42,
        null,
      ]) {
        const res = await ask(CENTRE_IDS.jih, { reason })
        expect({ reason, status: res.status, code: res.body.code }).toEqual({
          reason,
          status: 400,
          code: 'VALIDATION_FAILED',
        })
      }
      const extras = await ask(CENTRE_IDS.jih, {
        reason: REASON,
        granteeAccountId: await otherPlatformAdminId(db),
        approvedAt: AT,
      })
      expect({ status: extras.status, details: extras.body.details }).toEqual({
        status: 400,
        details: ['property granteeAccountId should not exist', 'property approvedAt should not exist'],
      })
      await ask(CENTRE_IDS.jih, { reason: 'x'.repeat(300) }).expect(201)
      expect(await db.supportGrant.count()).toBe(1)
    })
  })

  describe(`[GET] ${MINE}`, () => {
    it('lists the caller’s own requests of the last 30 days, newest first, with their states', async () => {
      freezeDate(AT)
      const now = new Date(AT)
      const old = await createSupportGrant(db, 'pending', { now: new Date(now.getTime() - 31 * DAY_MS) })
      const expired = await createSupportGrant(db, 'expired', { now, centreId: CENTRE_IDS.sever })
      const active = await createSupportGrant(db, 'active', { now })
      await createSupportGrant(db, 'pending', { now, granteeAccountId: await otherPlatformAdminId(db) })
      const res = await api().get(MINE).set(asPlatform())
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: [
          {
            id: active,
            centre: JIH_CENTRE,
            state: 'active',
            reason: REASON,
            requestedAt: later(-2 * HOUR_MS),
            validUntil: later(23 * HOUR_MS),
            centreUrl: 'http://jih.bookthesport.test',
          },
          {
            id: expired,
            centre: { id: CENTRE_IDS.sever, slug: 'sever', name: expect.any(String) },
            state: 'expired',
            reason: REASON,
            requestedAt: later(-50 * HOUR_MS),
            validUntil: later(-HOUR_MS),
            centreUrl: 'http://sever.bookthesport.test',
          },
        ],
      })
      expect(res.body.map((row: { id: string }) => row.id)).not.toContain(old)
    })
  })

  describe('centreUrl', () => {
    const urlIn = (env: string, customDomain: string | null) =>
      new SupportRequestsMapper().mapSupportRequestToDto(
        {
          centre: { id: CENTRE_IDS.jih, slug: 'jih', name: 'Sportcentrum Jih', customDomain },
        } as SupportRequestModel,
        {
          now: new Date(AT),
          publicWeb: { scheme: 'https', port: undefined },
          baseDomains: ['bookthesport.cz'],
          env,
        },
      ).centreUrl

    it('opens the custom domain in stage and production, the base domain elsewhere', () => {
      expect(urlIn('production', 'sportcentrum-jih.cz')).toBe('https://sportcentrum-jih.cz')
      expect(urlIn('stage', 'sportcentrum-jih.cz')).toBe('https://sportcentrum-jih.cz')
      expect(urlIn('development', 'sportcentrum-jih.cz')).toBe('https://jih.bookthesport.cz')
      expect(urlIn('production', null)).toBe('https://jih.bookthesport.cz')
    })
  })
})
