import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import { ACTIVITIES_PATH, BOOKING_PATH, RECEPTION_CALENDAR_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { OPENING_HOURS_TAG, PUBLIC_PATH as OPENING_HOURS_PUBLIC } from '../../src/catalogue/config'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ME_TAG } from '../../src/customer/config'
import { FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PUBLIC_PATH, SITE_TAG } from '../../src/site/config'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { createCustomerTestApp } from '../customer/customer-app'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const JIH_DOMAIN = 'sportcentrum-jih.test'
const ME = `/${ME_TAG}`
const CONTEXT = `/${CENTRE_CONTEXT_TAG}`
const SCRIPT = `/${CENTRE_CONTEXT_SCRIPT_PATH}`
const LOGO = `/${FILES_TAG}/${SITE_DOCUMENT_IDS.jihLogo}`
const SITE = `/${SITE_TAG}/${PUBLIC_PATH}`
const OPENING_HOURS = `/${OPENING_HOURS_TAG}/${OPENING_HOURS_PUBLIC}`
const PICKER = `/${BOOKING_PATH}/${ACTIVITIES_PATH}`
const STAFF_ROUTE = `/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${ACTIVITIES_PATH}`
const SUPPORT_ROUTE = '/customers/list'
const SELF_CHECK_IN = '/self-check-in'
const SCRIPT_PREFIX = 'window.__CENTRE_CONTEXT__='

/** ADR-0014: a 5xx body is generic; the code alone tells the web what to show. */
const CENTRE_SUSPENDED = { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }

/**
 * Data migration design §8.5, §17.3, plan P18: in `prelive` this centre's staff get in, and nobody else does. A public
 * route carries no token, so `CentreGuard` answers it; every other route waits for `AccessGuard` to know the caller.
 */
describe('A prelive centre', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)

  const setJihStatus = async (status: 'active' | 'prelive') => {
    await db.centre.update({ where: { id: JIH }, data: { status, suspendedAt: null } })
    const resolver = app.get(CentreResolver)
    resolver.invalidate('jih')
    resolver.invalidate(JIH_DOMAIN)
  }

  const expectClosed = (res: request.Response) => {
    expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
  }

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await seedSite(db)
    await setJihStatus('prelive')
  })

  afterEach(async () => {
    await deleteSupportGrants(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('@Public() routes', () => {
    it.each([
      ['the public site', SITE],
      ['the public opening hours', OPENING_HOURS],
    ])('answers 503 on %s, whoever asks', async (_name, path) => {
      expectClosed(await api().get(jih(path)))
      expectClosed(await api().get(jih(path)).set(getAuthHeader('test-centre-admin')))
    })

    it('the allowlist still passes: the centre context, its script, public files, health', async () => {
      const context = await api().get(jih(CONTEXT))
      expect(context.status).toBe(200)
      expect(context.body).toEqual(expect.objectContaining({ status: 'prelive', suspended: false, prelive: true }))

      const script = await api().get(jih(SCRIPT))
      expect(script.status).toBe(200)
      expect(script.text.startsWith(SCRIPT_PREFIX)).toBe(true)
      expect(script.text).toContain('"prelive":true')

      await api().get(jih(LOGO)).expect(200)
      await api().get('/health').expect(200)
    })
  })

  describe('a customer', () => {
    it('gets 503 on signed-in routes', async () => {
      expectClosed(await api().get(jih(ME)).set(getAuthHeader('test-customer')))
    })

    it('gets 503 on optional sign-in routes, with a token or as a guest', async () => {
      expectClosed(await api().get(jih(PICKER)).set(getAuthHeader('test-customer')))
      expectClosed(await api().get(jih(PICKER)))
    })

    it('still gets the allowlist', async () => {
      await api().get(jih(CONTEXT)).set(getAuthHeader('test-customer')).expect(200)
    })

    it('an invalid token on an optional route is still 401, never a guest', async () => {
      await api().get(jih(PICKER)).set({ Authorization: 'Bearer garbage' }).expect(401)
    })
  })

  describe('a guest', () => {
    it('on a signed-in route gets 401', async () => {
      await api().get(jih(ME)).expect(401)
      await api().get(jih(STAFF_ROUTE)).expect(401)
    })
  })

  describe('staff', () => {
    it("this centre's staff pass, on staff routes and on the routes every signed-in caller has", async () => {
      await api().get(jih(STAFF_ROUTE)).set(getAuthHeader('test-centre-admin')).expect(200)
      await api().get(jih(STAFF_ROUTE)).set(getAuthHeader('test-reception')).expect(200)
      await api().get(jih(ME)).set(getAuthHeader('test-centre-admin')).expect(200)
      await api().get(jih(PICKER)).set(getAuthHeader('test-centre-admin')).expect(200)
    })

    it("this centre's staff without two factors still get the 403 of a staff route", async () => {
      const res = await api()
        .get(jih(STAFF_ROUTE))
        .set(getAuthHeader('test-centre-admin', { twoFactor: false }))
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
    })

    it("another centre's staff get 503", async () => {
      expectClosed(await api().get(jih(STAFF_ROUTE)).set(getAuthHeader('test-sever-admin')))
      expectClosed(await api().get(jih(ME)).set(getAuthHeader('test-sever-admin')))
    })
  })

  describe('a platform admin', () => {
    it('with no grant gets 503', async () => {
      expectClosed(await api().get(jih(ME)).set(platformAdminToken()))
      expectClosed(await api().post(jih(SUPPORT_ROUTE)).set(platformAdminToken()).send({}))
      expectClosed(await api().get(jih(STAFF_ROUTE)).set(platformAdminToken()))
    })

    it.each(['pending', 'expired', 'revoked', 'declined'] as const)('with a %s grant gets 503', async (shape) => {
      await createSupportGrant(db, shape)
      expectClosed(await api().post(jih(SUPPORT_ROUTE)).set(platformAdminToken()).send({}))
    })

    it('with a live grant at another centre gets 503', async () => {
      await createSupportGrant(db, 'active', { centreId: CENTRE_IDS.sever })
      expectClosed(await api().post(jih(SUPPORT_ROUTE)).set(platformAdminToken()).send({}))
    })

    it('with a live grant but no two factors gets 503', async () => {
      await createSupportGrant(db, 'active')
      expectClosed(
        await api()
          .get(jih(ME))
          .set(platformAdminToken({ twoFactor: false })),
      )
    })

    it('with a live grant, support routes pass and others 404', async () => {
      await createSupportGrant(db, 'active')
      await api().post(jih(SUPPORT_ROUTE)).set(platformAdminToken()).send({}).expect(200)
      await api().get(jih(STAFF_ROUTE)).set(platformAdminToken()).expect(404)
    })

    it('with a live grant, GET /me answers: the read-only support layout boots from it', async () => {
      await createSupportGrant(db, 'active')
      const res = await api().get(jih(ME)).set(platformAdminToken())
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ staff: null, support: expect.any(Object) }))
    })
  })

  describe('the kiosk', () => {
    it('gets 503 with a paired token, and without one', async () => {
      const { token, hash } = createKioskToken()
      await inCentre(db, JIH, async (tx) => {
        const staff = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })
        await tx.checkInKiosk.create({ data: { centreId: JIH, tokenHash: hash, createdByStaffId: staff.id } })
      })
      expectClosed(
        await api()
          .post(jih(SELF_CHECK_IN))
          .set({ 'X-Kiosk-Token': token })
          .send({ qr: 'x'.repeat(43) }),
      )
      expectClosed(
        await api()
          .post(jih(SELF_CHECK_IN))
          .send({ qr: 'x'.repeat(43) }),
      )
    })
  })

  it('an active centre is unchanged by all of it', async () => {
    await setJihStatus('active')
    try {
      await api().get(jih(SITE)).expect(200)
      await api().get(jih(ME)).set(getAuthHeader('test-customer')).expect(200)
      const context = await api().get(jih(CONTEXT))
      expect(context.body).toEqual(expect.objectContaining({ status: 'active', suspended: false, prelive: false }))
    } finally {
      await setJihStatus('prelive')
    }
  })
})
