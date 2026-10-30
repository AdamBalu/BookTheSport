import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { PLATFORM_ME_PATH, PLATFORM_TAG } from '../../src/platform/config'
import { PlatformDb } from '../../src/platform/db/platform-db.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { inventory, pathProblem } from '../utils/route-inventory.utils'

const ME_URL = `/${PLATFORM_TAG}/${PLATFORM_ME_PATH}`
const CENTRE_HOST = `jih.${TEST_BASE_DOMAIN}`
/** Any well-formed id: the guards answer before a handler reads a path parameter. */
const ANY_ID = '00000000-0000-4000-8000-000000000000'

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'

describe('Platform access (design §2, §12)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  /** Every `Access.platformAdmin()` route of the app, path parameters filled in. */
  const platformRoutes = () =>
    inventory(app)
      .filter((r) => r.access === 'platformAdmin')
      .map((r) => {
        const space = r.route.indexOf(' ')
        const method = r.route.slice(0, space).toLowerCase() as Method
        return { method, url: r.route.slice(space + 1).replace(/:[A-Za-z]+/g, ANY_ID) }
      })

  describe('every platform route (route inventory)', () => {
    it('lists GET /platform/me', () => {
      expect(platformRoutes()).toEqual(expect.arrayContaining([{ method: 'get', url: ME_URL }]))
    })

    it('flags a /platform path declared with repeated slashes or another case (T3a review)', () => {
      expect(
        ['/platform/x', '//platform/x', '/Platform/x', '//PLATFORM//x', '/platform'].map((path) => [
          pathProblem('signedIn', path),
          pathProblem('platformAdmin', path),
        ]),
      ).toEqual(Array(5).fill(['non-platform route under /platform', undefined]))
      expect(pathProblem('platformAdmin', '/platformx')).toBe('platform route outside /platform')
      expect(pathProblem('signedIn', '/platformx')).toBeUndefined()
    })

    it('answers 401 without a token and with a garbage token', async () => {
      for (const { method, url } of platformRoutes()) {
        for (const auth of [{}, { Authorization: 'Bearer garbage' }]) {
          const res = await api()
            [method](url)
            .set({ Host: platformHost, ...auth })
          expect({ url, status: res.status }).toEqual({ url, status: 401 })
        }
      }
    })

    it("answers a customer and a centre admin with Nest's unknown-route 404", async () => {
      for (const { method, url } of platformRoutes()) {
        for (const identity of ['test-customer', 'test-centre-admin'] as const) {
          const res = await api()
            [method](url)
            .set({ Host: platformHost, ...getAuthHeader(identity) })
          expect({ identity, url, status: res.status, body: res.body }).toEqual({
            identity,
            url,
            status: 404,
            body: { statusCode: 404, code: 'NOT_FOUND', message: `Cannot ${method.toUpperCase()} ${url}` },
          })
        }
      }
    })

    it('answers a platform admin without otp in amr with 403 TWO_FACTOR_REQUIRED', async () => {
      for (const { method, url } of platformRoutes()) {
        const res = await api()
          [method](url)
          .set({ Host: platformHost, ...platformAdminToken({ twoFactor: false }) })
        expect({ url, status: res.status, body: res.body }).toEqual({
          url,
          status: 403,
          body: {
            statusCode: 403,
            code: 'TWO_FACTOR_REQUIRED',
            message: 'Platform routes require a sign-in with two factors.',
          },
        })
      }
    })

    it('answers a valid platform token on any other host with 404 (host pinning)', async () => {
      const otherHosts: Record<string, string>[] = [
        ...[CENTRE_HOST, 'sportcentrum-jih.test', 'localhost', `x.${platformHost}`].map((host) => ({ Host: host })),
        // T2 review: X-Forwarded-Host is not trusted from an untrusted hop (TRUST_PROXY), so it cannot spoof the host.
        { Host: CENTRE_HOST, 'X-Forwarded-Host': platformHost },
      ]
      for (const { method, url } of platformRoutes()) {
        for (const host of otherHosts) {
          const res = await api()
            [method](url)
            .set({ ...host, ...platformAdminToken() })
          expect({ host, url, status: res.status, body: res.body }).toEqual({
            host,
            url,
            status: 404,
            body: { statusCode: 404, code: 'NOT_FOUND', message: `Cannot ${method.toUpperCase()} ${url}` },
          })
        }
      }
    })
  })

  it('compares the platform host case-insensitively', async () => {
    const res = await api()
      .get(ME_URL)
      .set({ Host: platformHost.toUpperCase(), ...platformAdminToken() })
    expect(res.status).toBe(200)
  })

  describe(`[GET] ${ME_URL}`, () => {
    it("answers the platform admin's own identity and mirrors the account", async () => {
      const res = await api()
        .get(ME_URL)
        .set({ Host: platformHost, ...platformAdminToken() })
      const identity = {
        email: TEST_IDENTITIES['test-platform-admin'].email,
        firstName: 'Test',
        lastName: 'test-platform-admin',
      }
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ ...identity, centreBaseDomain: TEST_BASE_DOMAIN })
      const account = await db.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-platform-admin'].subject },
        select: { email: true, firstName: true, lastName: true },
      })
      expect(account).toEqual(identity)
    })

    it('answers the same 404 on a centre host as on the platform host for a centre admin (both directions)', async () => {
      const centreToken = getAuthHeader('test-centre-admin')
      const onPlatform = await api()
        .get(ME_URL)
        .set({ Host: platformHost, ...centreToken })
      const platformOnCentre = await api()
        .get(ME_URL)
        .set({ Host: CENTRE_HOST, ...platformAdminToken() })
      expect([onPlatform.status, platformOnCentre.status]).toEqual([404, 404])
      expect(onPlatform.body).toEqual(platformOnCentre.body)
    })
  })

  describe('PlatformDb and TenantDb never nest (design §3)', () => {
    const inCls = <T>(fn: () => Promise<T>): Promise<T> => app.get(ClsService).run(fn)

    it('runs as bts_platform, which bypasses row level security', async () => {
      const result = await inCls(() =>
        app.get(PlatformDb).run(async (tx) => {
          const [row] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user::text AS role`
          return { role: row?.role, staff: await tx.staffMember.count() }
        }),
      )
      expect(result).toEqual({ role: 'bts_platform', staff: await db.staffMember.count() })
    })

    it('refuses PlatformDb.run inside TenantDb.run', async () => {
      await expect(
        inCls(() => app.get(TenantDb).run(CENTRE_IDS.jih, () => app.get(PlatformDb).run(() => Promise.resolve(1)))),
      ).rejects.toThrow('PlatformDb.run cannot be nested in another transaction.')
    })

    it('refuses TenantDb.run inside PlatformDb.run', async () => {
      await expect(
        inCls(() => app.get(PlatformDb).run(() => app.get(TenantDb).run(CENTRE_IDS.jih, () => Promise.resolve(1)))),
      ).rejects.toThrow('TenantDb.run cannot run inside PlatformDb.run.')
    })

    it('refuses PlatformDb.run inside PlatformDb.run', async () => {
      await expect(
        inCls(() => app.get(PlatformDb).run(() => app.get(PlatformDb).run(() => Promise.resolve(1)))),
      ).rejects.toThrow('PlatformDb.run cannot be nested in another transaction.')
    })

    it('keeps both kinds working in the same CLS context after a caught rejecting PlatformDb.run (T2 review)', async () => {
      const result = await inCls(async () => {
        const failed = await app
          .get(PlatformDb)
          .run(() => Promise.reject(new Error('step failed')))
          .catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
        const jih = await app.get(TenantDb).run(CENTRE_IDS.jih, (tx) => tx.staffMember.count())
        const all = await app.get(PlatformDb).run((tx) => tx.staffMember.count())
        return [failed, jih, all]
      })
      expect(result).toEqual([
        'step failed',
        await db.staffMember.count({ where: { centreId: CENTRE_IDS.jih } }),
        await db.staffMember.count(),
      ])
    })

    it('runs the steps of one sequence one after another, either kind', async () => {
      const result = await inCls(async () => {
        const all = await app.get(PlatformDb).run((tx) => tx.staffMember.count())
        const jih = await app.get(TenantDb).run(CENTRE_IDS.jih, (tx) => tx.staffMember.count())
        const again = await app.get(PlatformDb).run((tx) => tx.staffMember.count())
        return [all, jih, again]
      })
      const all = await db.staffMember.count()
      const jih = await db.staffMember.count({ where: { centreId: CENTRE_IDS.jih } })
      expect(jih).toBeLessThan(all) // row level security is visible: the tenant step sees jih's staff only
      expect(result).toEqual([all, jih, all])
    })

    it('serves platform and tenant requests in parallel (one shared PGlite transaction mutex)', async () => {
      // Listening first: on an idle server supertest starts it itself and queues 'listening'/'error'/'close' listeners
      // per request until it is up; 12 at once trip Node's MaxListenersExceededWarning. app.close() stops it.
      await app.listen(0, '127.0.0.1')
      const platform = Array.from({ length: 6 }, () =>
        api()
          .get(ME_URL)
          .set({ Host: platformHost, ...platformAdminToken() }),
      )
      const tenant = Array.from({ length: 6 }, () =>
        api().get(centreUrl('jih', '/me')).set(getAuthHeader('test-customer')),
      )
      const responses = await Promise.all([...platform, ...tenant])
      expect(responses.map((r) => r.status)).toEqual(Array.from({ length: 12 }, () => 200))
    })
  })
})
