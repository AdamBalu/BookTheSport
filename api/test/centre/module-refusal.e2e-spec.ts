import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import { COMGATE_NOTIFY_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreModuleColumns, CentreModuleEnum, moduleColumnsOf } from '../../src/tenancy/centre-modules'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { createCustomerTestApp } from '../customer/customer-app'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { ALL_MODULES_ON, centreUrl, inCentre, setCentreModules } from '../utils/centre.utils'
import { inventory, RouteEntry } from '../utils/route-inventory.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const ANY_ID = '00000000-0000-4000-8000-00000000abcd'
const MODULE_OFF = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
const CENTRE_SUSPENDED = { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }
const CALENDAR = '/reception/calendar/activities'
const RULES = '/booking/rules'
const PICKER = '/booking/activities'
const PUBLIC_PRODUCTS = '/site/public/products'
const CUSTOMER_BOOKINGS = `/customers/${ANY_ID}/bookings`
const SELF_CHECK_IN = '/self-check-in'

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
type TaggedRoute = RouteEntry & { modules: { kind: 'all' | 'any'; modules: readonly CentreModuleEnum[] } }

/** Rule 2 refuses Benefit cards on with Rezervace or Check-in off, so a fixture turns it off with them (design §3). */
const columnsWithOff = (off: readonly CentreModuleEnum[]): CentreModuleColumns => {
  const set = { ...ALL_MODULES_ON }
  for (const module of off) set[module] = false
  if (!set[CentreModuleEnum.RESERVATIONS] || !set[CentreModuleEnum.CHECK_IN])
    set[CentreModuleEnum.BENEFIT_CARDS] = false
  return moduleColumnsOf(set)
}

const isTagged = (route: RouteEntry): route is TaggedRoute =>
  route.modules !== undefined && route.modules.kind !== 'core'

/**
 * Centre modules design §7.4, §16: every route the inventory tags, built from the inventory, so a new route is covered
 * with no change here. Jest can't declare tests from a booted app, so each case walks the routes and reports every
 * wrong answer at once. Path parameters are a fixed uuid and the body is empty, as guards run before pipes.
 */
describe('A switched-off module', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let kioskToken: string
  let tagged: TaggedRoute[]

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const setOff = (...off: CentreModuleEnum[]) => setCentreModules(app, db, JIH, columnsWithOff(off))
  const setStatus = async (status: 'active' | 'prelive' | 'suspended') => {
    const centre = await db.centre.update({
      where: { id: JIH },
      data: { status, suspendedAt: status === 'suspended' ? new Date('2026-01-01T00:00:00Z') : null },
    })
    app.get(CentreResolver).invalidateCentre(centre)
  }

  /** A token by the route's access kind: the highest staff role, the customer, a paired kiosk, none for public. */
  const headersFor = (access: RouteEntry['access']): Record<string, string> => {
    if (access === 'staff') return getAuthHeader('test-centre-admin')
    if (access === 'signedIn') return getAuthHeader('test-customer')
    if (access === 'kiosk') return { 'X-Kiosk-Token': kioskToken }
    return {}
  }

  const answer = async ({ route, access }: TaggedRoute) => {
    const [method, path] = route.split(' ') as [string, string]
    const url = jih(path.replace(/:[A-Za-z]+/g, ANY_ID))
    const res = await api()[method.toLowerCase() as Method](url).set(headersFor(access)).send({})
    return { route, status: res.status, body: res.body as unknown }
  }

  /** The routes among `routes` whose answer isn't the refusal, each with what it said. */
  const notRefused = async (routes: readonly TaggedRoute[]) => {
    const wrong: unknown[] = []
    for (const route of routes) {
      const res = await answer(route)
      if (res.status !== 404 || JSON.stringify(res.body) !== JSON.stringify(MODULE_OFF)) wrong.push(res)
    }
    return wrong
  }

  const refused = async (routes: readonly TaggedRoute[]) => {
    const wrong: string[] = []
    for (const route of routes) {
      const res = await answer(route)
      if ((res.body as { code?: string }).code === 'MODULE_OFF') wrong.push(route.route)
    }
    return wrong
  }

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    const { token, hash } = createKioskToken()
    kioskToken = token
    await inCentre(db, JIH, async (tx) => {
      const staff = await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })
      await tx.checkInKiosk.create({ data: { centreId: JIH, tokenHash: hash, createdByStaffId: staff.id } })
    })
    tagged = inventory(app).filter(isTagged)
  })

  afterEach(async () => {
    await setOff()
    await setStatus('active')
  })

  afterAll(async () => {
    await app.close()
  })

  describe('every tagged route', () => {
    it('covers the routes of each module', () => {
      const modules = new Set(tagged.flatMap((route) => route.modules.modules))
      expect([...modules].sort()).toEqual(
        Object.values(CentreModuleEnum)
          .filter((module) => module !== CentreModuleEnum.STUDENT_STATUS)
          .sort(),
      )
      expect(tagged.length).toBeGreaterThan(100)
    })

    it('answers 404 MODULE_OFF with one module of an `all` off, for each of its modules', async () => {
      const wrong: unknown[] = []
      for (const module of Object.values(CentreModuleEnum)) {
        const routes = tagged.filter((r) => r.modules.kind === 'all' && r.modules.modules.includes(module))
        if (routes.length === 0) continue
        await setOff(module)
        wrong.push(...(await notRefused(routes)))
      }
      expect(wrong).toEqual([])
    })

    it('answers 404 MODULE_OFF with every module of an `any` off', async () => {
      const routes = tagged.filter((r) => r.modules.kind === 'any')
      expect(routes.length).toBeGreaterThan(0)
      await setOff(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
      expect(await notRefused(routes)).toEqual([])
    })

    it('does not refuse an `any` with one of its modules still on', async () => {
      const routes = tagged.filter((r) => r.modules.kind === 'any')
      for (const module of [CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS]) {
        await setOff(module)
        expect(await refused(routes)).toEqual([])
      }
    })

    it('does not refuse anything with every module on', async () => {
      await setOff()
      expect(await refused(tagged)).toEqual([])
    })
  })

  describe('the order of answers', () => {
    it('answers 401 to no token, not MODULE_OFF', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      await api().get(jih(CALENDAR)).expect(401)
      await api().get(jih(CALENDAR)).set({ Authorization: 'Bearer garbage' }).expect(401)
    })

    it('answers a customer on a staff route the unknown-route 404, so the module stays unknown', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      const res = await api().get(jih(CALENDAR)).set(getAuthHeader('test-customer'))
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 404,
        code: 'NOT_FOUND',
      })
    })

    it('answers staff without 2FA 403, and reception on a centre admin route 403', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      const noOtp = await api()
        .get(jih(CALENDAR))
        .set(getAuthHeader('test-reception', { twoFactor: false }))
      expect({ status: noOtp.status, code: (noOtp.body as { code: string }).code }).toEqual({
        status: 403,
        code: 'TWO_FACTOR_REQUIRED',
      })
      const res = await api().put(jih(RULES)).set(getAuthHeader('test-reception')).send({})
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 403,
        code: 'FORBIDDEN',
      })
    })

    it('answers MODULE_OFF to a role that may reach the route', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      const res = await api().get(jih(CALENDAR)).set(getAuthHeader('test-reception'))
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
    })

    it('answers a guest 503 at a prelive centre, and its staff MODULE_OFF', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      await setStatus('prelive')
      const guest = await api().get(jih(PICKER))
      expect({ status: guest.status, body: guest.body as unknown }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
      const staff = await api().get(jih(CALENDAR)).set(getAuthHeader('test-reception'))
      expect({ status: staff.status, body: staff.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
    })

    it('answers a guest 503 on the public products of a prelive centre, and MODULE_OFF at a live one', async () => {
      await setOff(CentreModuleEnum.PASSES, CentreModuleEnum.VOUCHERS)
      const live = await api().get(jih(PUBLIC_PRODUCTS))
      expect({ status: live.status, body: live.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
      await setStatus('prelive')
      const guest = await api().get(jih(PUBLIC_PRODUCTS))
      expect({ status: guest.status, body: guest.body as unknown }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
    })

    it('answers a support reader MODULE_OFF on a pinned read of an off module', async () => {
      await createSupportGrant(db, 'active')
      try {
        await setOff(CentreModuleEnum.RESERVATIONS)
        const res = await api().get(jih(CUSTOMER_BOOKINGS)).set(platformAdminToken())
        expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('answers 503 at a suspended centre, whoever asks', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      await setStatus('suspended')
      for (const headers of [{}, getAuthHeader('test-reception')]) {
        const res = await api().get(jih(CALENDAR)).set(headers)
        expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
      }
    })

    it('answers MODULE_OFF, not 400, to a body that would fail validation', async () => {
      await setOff(CentreModuleEnum.RESERVATIONS)
      const res = await api().put(jih(RULES)).set(getAuthHeader('test-centre-admin')).send({ notAField: true })
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
    })

    it('answers a paired kiosk MODULE_OFF with Check-in off, and no token 401', async () => {
      await setOff(CentreModuleEnum.CHECK_IN)
      const res = await api().post(jih(SELF_CHECK_IN)).set({ 'X-Kiosk-Token': kioskToken }).send({})
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 404, body: MODULE_OFF })
      await api().post(jih(SELF_CHECK_IN)).send({}).expect(401)
    })
  })

  describe('a route that stays core', () => {
    it.each([
      ['Rezervace', CentreModuleEnum.RESERVATIONS],
      ['Permanentky', CentreModuleEnum.PASSES],
    ])('answers with %s and everything else that may be off, off', async (_name, kept) => {
      const others = Object.values(CentreModuleEnum).filter((module) => module !== kept)
      await setOff(...others)
      await api().get(jih('/site/public')).expect(200)
      await api().get(jih('/me/payments')).set(getAuthHeader('test-customer')).expect(200)
      await api().get(jih('/refunds')).set(getAuthHeader('test-centre-admin')).expect(200)
      await api().get(jih('/customer-data/retention')).set(getAuthHeader('test-centre-admin')).expect(200)
      const notify = await api()
        .post(jih(`/${COMGATE_NOTIFY_PATH}`))
        .send({})
      expect((notify.body as { code?: string }).code).not.toBe('MODULE_OFF')
    })
  })
})
