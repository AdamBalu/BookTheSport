import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG, ME_TAG } from '../../src/customer/config'
import {
  APPROVE_PATH,
  BOOKINGS_PATH,
  CARD_PATH,
  CUSTOMER_PARAM,
  DECLINE_PATH,
  GRANT_PARAM,
  LIST_PATH,
  SEARCH_PATH,
  SUPPORT_GRANTS_TAG,
  SUPPORT_REVOKE_PATH,
} from '../../src/customer-desk/config'
import { CENTRES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { SUPPORT_REQUESTS_PATH } from '../../src/platform/support/support-requests.controller'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { inventory } from '../utils/route-inventory.utils'
import { expectForeignCentre404, expectStaffProtected, expectSupportProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants, otherPlatformAdminId } from '../utils/support.utils'
import { createCardTestApp, JIH } from './card-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const HOUR_MS = 3_600_000
const later = (ms: number) => new Date(new Date(AT).getTime() + ms).toISOString()
const EVA = PEOPLE_IDS.evaSvobodova
const ANY_ID = '00000000-0000-4000-8000-000000000000'
const GRANTS = `/${SUPPORT_GRANTS_TAG}`
const grantUrl = (path: string, id: string) => centreUrl('jih', `${GRANTS}/${path.replace(`:${GRANT_PARAM}`, id)}`)
const customerUrl = (path: string, id: string) =>
  centreUrl('jih', `/${CUSTOMERS_TAG}/${path.replace(`:${CUSTOMER_PARAM}`, id)}`)
const CARD = customerUrl(CARD_PATH, EVA)
const BOOKINGS = `${customerUrl(BOOKINGS_PATH, EVA)}?scope=upcoming`
const SEARCH = centreUrl('jih', `/${CUSTOMERS_TAG}/${SEARCH_PATH}`)
const LIST = centreUrl('jih', `/${CUSTOMERS_TAG}/${LIST_PATH}`)

/**
 * Customers T7 (design §2.11, §8.5, §12.1; XC-20): the centre admin approves platform support's request for 24, 48 or 72
 * h, declines it or revokes it; under an active grant the platform admin reads the pinned support routes only (with
 * 2FA), each read logged as `support_view` with the grant, and every other staff route answers the unknown-route 404.
 */
describe('SupportGrantsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let accounts: Record<'platform' | 'admin', string>
  let adminStaffId: string

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    accounts = {
      platform: await accountIdOf(db, 'test-platform-admin'),
      admin: await accountIdOf(db, 'test-centre-admin'),
    }
    adminStaffId = (await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: accounts.admin } }))
      .id
  })

  afterEach(async () => {
    jest.useRealTimers()
    await db.auditLogEntry.deleteMany({ where: { entityType: 'SupportGrant' } })
    await db.personalDataAccess.deleteMany({ where: { centreId: JIH } })
    await deleteSupportGrants(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const asAdmin = getAuthHeader('test-centre-admin')
  const views = () =>
    db.personalDataAccess.findMany({
      where: { centreId: JIH },
      orderBy: { id: 'asc' },
      select: { kind: true, actorAccountId: true, customerProfileId: true, supportGrantId: true },
    })
  const audits = () =>
    db.auditLogEntry.findMany({
      where: { entityType: 'SupportGrant' },
      orderBy: { id: 'asc' },
      select: {
        centreId: true,
        actorAccountId: true,
        actorKind: true,
        entityId: true,
        oldValues: true,
        newValues: true,
      },
    })
  const grantDto = (id: string, overrides: Record<string, unknown>) => ({
    id,
    grantee: { name: 'Test PlatformAdmin', email: TEST_IDENTITIES['test-platform-admin'].email },
    reason: 'Zákaznice hlásí chybu v kartě',
    requestedAt: expect.any(String),
    validUntil: null,
    approvedByName: null,
    ...overrides,
  })

  describe(`[GET] ${GRANTS}`, () => {
    it('is the centre admin’s: the staff matrix with reception refused, and 404 for a support reader', async () => {
      await expectStaffProtected(app, 'get', centreUrl('jih', GRANTS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await createSupportGrant(db, 'active')
      const res = await api().get(centreUrl('jih', GRANTS)).set(platformAdminToken())
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('lists the requests newest first with each derived state, never caching', async () => {
      const now = new Date()
      const ids = {} as Record<'expired' | 'revoked' | 'declined' | 'lapsed' | 'active' | 'pending', string>
      for (const shape of ['expired', 'revoked', 'declined', 'lapsed', 'active', 'pending'] as const) {
        ids[shape] = await createSupportGrant(db, shape, { now })
      }
      const other = await createSupportGrant(db, 'pending', { granteeAccountId: await otherPlatformAdminId(db), now })
      await createSupportGrant(db, 'pending', { centreId: CENTRE_IDS.sever, now })
      const res = await api().get(centreUrl('jih', GRANTS)).set(asAdmin)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      const at = (hours: number) => new Date(now.getTime() + hours * HOUR_MS).toISOString()
      expect(res.body).toEqual([
        grantDto(other, { state: 'pending', grantee: { name: 'Jina Podpora', email: 'jina.podpora@example.cz' } }),
        grantDto(ids.pending, { state: 'pending' }),
        grantDto(ids.active, { state: 'active', validUntil: at(23) }),
        grantDto(ids.declined, { state: 'declined' }),
        grantDto(ids.revoked, { state: 'revoked', validUntil: at(22) }),
        grantDto(ids.lapsed, { state: 'expired' }),
        grantDto(ids.expired, { state: 'expired', validUntil: at(-1) }),
      ])
    })
  })

  describe(`[POST] ${GRANTS}/${APPROVE_PATH}`, () => {
    it('has the staff matrix with reception refused, and answers another centre’s grant with 404', async () => {
      const id = await createSupportGrant(db, 'pending')
      await expectStaffProtected(app, 'post', grantUrl(APPROVE_PATH, id), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await createSupportGrant(db, 'pending', { centreId: CENTRE_IDS.sever })
      await expectForeignCentre404(app, 'post', grantUrl(APPROVE_PATH, sever), { hours: 24 })
      await expectForeignCentre404(app, 'post', grantUrl(APPROVE_PATH, ANY_ID), { hours: 24 })
    })

    it('approves a pending request for the chosen hours from now, audited with the state only', async () => {
      freezeDate(AT)
      const id = await createSupportGrant(db, 'pending', { now: new Date(AT) })
      const res = await api().post(grantUrl(APPROVE_PATH, id)).set(asAdmin).send({ hours: 48 })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: grantDto(id, { state: 'active', validUntil: later(48 * HOUR_MS), approvedByName: 'Test CentreAdmin' }),
      })
      expect(
        await db.supportGrant.findUniqueOrThrow({
          where: { id },
          select: { approvedAt: true, validUntil: true, grantedByStaffId: true, updatedBy: true },
        }),
      ).toEqual({
        approvedAt: new Date(AT),
        validUntil: new Date(later(48 * HOUR_MS)),
        grantedByStaffId: adminStaffId,
        updatedBy: accounts.admin,
      })
      expect(await audits()).toEqual([
        {
          centreId: JIH,
          actorAccountId: accounts.admin,
          actorKind: 'staff',
          entityId: id,
          oldValues: { state: 'pending', validUntil: null },
          newValues: { state: 'active', validUntil: later(48 * HOUR_MS) },
        },
      ])
    })

    it('refuses anything but a pending request with 409 SUPPORT_GRANT_NOT_PENDING, and changes nothing', async () => {
      for (const shape of ['active', 'expired', 'lapsed', 'declined', 'revoked'] as const) {
        const id = await createSupportGrant(db, shape)
        const res = await api().post(grantUrl(APPROVE_PATH, id)).set(asAdmin).send({ hours: 24 })
        expect({ shape, status: res.status, body: res.body }).toEqual({
          shape,
          status: 409,
          body: {
            statusCode: 409,
            code: 'SUPPORT_GRANT_NOT_PENDING',
            message: 'This support request is no longer waiting for a decision.',
          },
        })
      }
      expect(await audits()).toEqual([])
    })

    it('approves once when two approvals race: one 200, one 409', async () => {
      const id = await createSupportGrant(db, 'pending')
      const approve = () => api().post(grantUrl(APPROVE_PATH, id)).set(asAdmin).send({ hours: 24 })
      const statuses = (await Promise.all([approve(), approve()])).map((res) => res.status).sort()
      expect(statuses).toEqual([200, 409])
      expect(await audits()).toHaveLength(1)
    })

    it('takes only 24, 48 or 72 hours and rejects every other field', async () => {
      const id = await createSupportGrant(db, 'pending')
      const send = (body: object) => api().post(grantUrl(APPROVE_PATH, id)).set(asAdmin).send(body)
      for (const hours of [12, 73, 0, '24', 24.5, null]) {
        const res = await send({ hours })
        expect({ hours, status: res.status, code: res.body.code }).toEqual({
          hours,
          status: 400,
          code: 'VALIDATION_FAILED',
        })
      }
      const extras = await send({
        hours: 24,
        validUntil: later(HOUR_MS),
        approvedAt: AT,
        grantedByStaffId: adminStaffId,
      })
      expect({ status: extras.status, body: extras.body }).toEqual({
        status: 400,
        body: {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details: [
            'property validUntil should not exist',
            'property approvedAt should not exist',
            'property grantedByStaffId should not exist',
          ],
        },
      })
      const empty = await send({})
      expect(empty.body.details).toEqual(['hours must be one of the following values: 24, 48, 72'])
    })
  })

  describe(`[POST] ${GRANTS}/${DECLINE_PATH}`, () => {
    it('has the staff matrix, and answers another centre’s grant with 404', async () => {
      const id = await createSupportGrant(db, 'pending')
      await expectStaffProtected(app, 'post', grantUrl(DECLINE_PATH, id), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await createSupportGrant(db, 'pending', { centreId: CENTRE_IDS.sever })
      await expectForeignCentre404(app, 'post', grantUrl(DECLINE_PATH, sever))
    })

    it('declines a pending request (audited) and refuses an active one with 409', async () => {
      const id = await createSupportGrant(db, 'pending')
      const res = await api().post(grantUrl(DECLINE_PATH, id)).set(asAdmin)
      expect({ status: res.status, body: res.body }).toEqual({ status: 200, body: grantDto(id, { state: 'declined' }) })
      expect(await audits()).toEqual([
        expect.objectContaining({ entityId: id, oldValues: { state: 'pending' }, newValues: { state: 'declined' } }),
      ])
      const again = await api().post(grantUrl(DECLINE_PATH, id)).set(asAdmin)
      expect({ status: again.status, code: again.body.code }).toEqual({
        status: 409,
        code: 'SUPPORT_GRANT_NOT_PENDING',
      })
      const active = await createSupportGrant(db, 'active')
      const refused = await api().post(grantUrl(DECLINE_PATH, active)).set(asAdmin)
      expect({ status: refused.status, code: refused.body.code }).toEqual({
        status: 409,
        code: 'SUPPORT_GRANT_NOT_PENDING',
      })
    })
  })

  describe(`[POST] ${GRANTS}/${SUPPORT_REVOKE_PATH}`, () => {
    it('has the staff matrix, and answers another centre’s grant with 404', async () => {
      const id = await createSupportGrant(db, 'active')
      await expectStaffProtected(app, 'post', grantUrl(SUPPORT_REVOKE_PATH, id), {
        minRole: StaffRoleEnum.CENTRE_ADMIN,
      })
      const sever = await createSupportGrant(db, 'active', { centreId: CENTRE_IDS.sever })
      await expectForeignCentre404(app, 'post', grantUrl(SUPPORT_REVOKE_PATH, sever))
    })

    it('revokes an active grant at once: the next support read is the unknown-route 404', async () => {
      const id = await createSupportGrant(db, 'active')
      expect((await api().get(CARD).set(platformAdminToken())).status).toBe(200)
      const res = await api().post(grantUrl(SUPPORT_REVOKE_PATH, id)).set(asAdmin)
      expect({ status: res.status, state: res.body.state }).toEqual({ status: 200, state: 'revoked' })
      expect(await audits()).toEqual([
        expect.objectContaining({ entityId: id, oldValues: { state: 'active' }, newValues: { state: 'revoked' } }),
      ])
      const after = await api().get(CARD).set(platformAdminToken())
      expect({ status: after.status, code: after.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('refuses a grant that is not active with 409 SUPPORT_GRANT_NOT_ACTIVE', async () => {
      for (const shape of ['pending', 'expired', 'declined', 'revoked'] as const) {
        const id = await createSupportGrant(db, shape)
        const res = await api().post(grantUrl(SUPPORT_REVOKE_PATH, id)).set(asAdmin)
        expect({ shape, status: res.status, body: res.body }).toEqual({
          shape,
          status: 409,
          body: { statusCode: 409, code: 'SUPPORT_GRANT_NOT_ACTIVE', message: 'This support access is not active.' },
        })
      }
    })
  })

  describe('support reads (XC-20)', () => {
    it(`[GET] ${CARD_PATH}: only under an active grant of the caller's own at this centre, logged per read`, async () => {
      const res = await expectSupportProtected(app, db, 'get', CARD)
      expect(res.body).toEqual(
        expect.objectContaining({ id: EVA, grantableGroups: [], viewer: { support: true, role: null } }),
      )
      expect(res.headers['cache-control']).toBe('no-store')
      const rows = await views()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toEqual({
        kind: 'support_view',
        actorAccountId: accounts.platform,
        customerProfileId: EVA,
        supportGrantId: expect.any(String),
      })
    })

    it(`[POST] ${SEARCH_PATH} and ${LIST_PATH}: the same rules, one support_view per returned customer`, async () => {
      const search = await expectSupportProtected(app, db, 'post', SEARCH, { q: 'Svobodová' })
      expect(search.body.items.map((hit: { id: string }) => hit.id)).toEqual([EVA])
      const list = await expectSupportProtected(app, db, 'post', LIST, { pageSize: 100, pageNumber: 0 })
      const listed: string[] = list.body.data.map((row: { id: string }) => row.id)
      expect(listed).toContain(EVA)
      const rows = await views()
      expect(new Set(rows.map((row) => row.supportGrantId)).size).toBe(2)
      expect(rows.map((row) => [row.kind, row.actorAccountId, row.customerProfileId])).toEqual(
        [EVA, ...listed].map((id) => ['support_view', accounts.platform, id]),
      )
    })

    it('a staff search or list is not logged', async () => {
      await api().post(SEARCH).set(asAdmin).send({ q: 'Svobodová' }).expect(200)
      await api().post(LIST).set(asAdmin).send({}).expect(200)
      expect(await views()).toEqual([])
    })

    it(`[GET] ${BOOKINGS_PATH}: the same rules, one support_view per read, never coalesced`, async () => {
      await expectSupportProtected(app, db, 'get', BOOKINGS)
      const grantId = await createSupportGrant(db, 'active')
      await api().get(BOOKINGS).set(platformAdminToken()).expect(200)
      await api().get(CARD).set(platformAdminToken()).expect(200)
      await api().get(CARD).set(platformAdminToken()).expect(200)
      const row = {
        kind: 'support_view',
        actorAccountId: accounts.platform,
        customerProfileId: EVA,
        supportGrantId: grantId,
      }
      expect((await views()).slice(-3)).toEqual([row, row, row])
    })

    it('a staff read of the history is not logged; a staff card open stays a coalesced card_view', async () => {
      await api().get(BOOKINGS).set(asAdmin).expect(200)
      await api().get(CARD).set(asAdmin).expect(200)
      await api().get(CARD).set(asAdmin).expect(200)
      expect(await views()).toEqual([
        { kind: 'card_view', actorAccountId: accounts.admin, customerProfileId: EVA, supportGrantId: null },
      ])
    })

    it('ends with the grant: approved at AT for 24 h, the read at AT + 24 h is the unknown-route 404', async () => {
      freezeDate(AT)
      const id = await createSupportGrant(db, 'pending', { now: new Date(AT) })
      await api().post(grantUrl(APPROVE_PATH, id)).set(asAdmin).send({ hours: 24 }).expect(200)
      freezeDate(later(24 * HOUR_MS - 1))
      await api().get(CARD).set(platformAdminToken()).expect(200)
      freezeDate(later(24 * HOUR_MS))
      const res = await api().get(CARD).set(platformAdminToken())
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('answers every other staff route with the unknown-route 404 under an active grant (read-only)', async () => {
      await createSupportGrant(db, 'active')
      const others = inventory(app).filter((route) => route.access === 'staff' && !route.support)
      expect(others.length).toBeGreaterThan(20)
      for (const { route } of others) {
        const [method, path] = route.split(' ') as [string, string]
        const url = centreUrl('jih', path.replace(/:[A-Za-z]+/g, ANY_ID))
        const verb = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'
        const res = await api()[verb](url).set(platformAdminToken()).send({})
        expect({ route, status: res.status, body: res.body }).toEqual({
          route,
          status: 404,
          body: { statusCode: 404, code: 'NOT_FOUND', message: `Cannot ${method} ${url}` },
        })
      }
    })

    it('reads a platform admin who is also staff here as staff: card_view, no support', async () => {
      const member = await inCentre(db, JIH, (tx) =>
        tx.staffMember.create({
          data: {
            centreId: JIH,
            userAccountId: accounts.platform,
            role: 'reception',
            activatedAt: new Date('2026-10-01T09:00:00.000Z'),
          },
        }),
      )
      try {
        await createSupportGrant(db, 'active')
        const res = await api().get(CARD).set(platformAdminToken())
        expect({ status: res.status, viewer: res.body.viewer }).toEqual({
          status: 200,
          viewer: { support: false, role: 'reception' },
        })
        expect(await views()).toEqual([
          { kind: 'card_view', actorAccountId: accounts.platform, customerProfileId: EVA, supportGrantId: null },
        ])
        const me = await api()
          .get(centreUrl('jih', `/${ME_TAG}`))
          .set(platformAdminToken())
        expect(me.body.support).toBeNull()
      } finally {
        await db.staffMember.delete({ where: { id: member.id } })
      }
    })

    it('GET /me carries the active grant for the support layout, and null without one', async () => {
      const me = () =>
        api()
          .get(centreUrl('jih', `/${ME_TAG}`))
          .set(platformAdminToken())
      expect((await me()).body.support).toBeNull()
      const grantId = await createSupportGrant(db, 'active')
      const { validUntil } = await db.supportGrant.findUniqueOrThrow({ where: { id: grantId } })
      expect((await me()).body.support).toEqual({ grantId, validUntil: validUntil?.toISOString() })
      const sever = await api()
        .get(centreUrl('sever', `/${ME_TAG}`))
        .set(platformAdminToken())
      expect(sever.body.support).toBeNull()
      const noOtp = await api()
        .get(centreUrl('jih', `/${ME_TAG}`))
        .set(platformAdminToken({ twoFactor: false }))
      expect(noOtp.body.support).toBeNull()
    })

    it('runs the XC-20 flow: request on the platform host, pending is 404, approved reads, revoked is 404', async () => {
      const requested = await api()
        .post(`/${PLATFORM_TAG}/${CENTRES_PATH}/${JIH}/${SUPPORT_REQUESTS_PATH}`)
        .set({ Host: platformHost, ...platformAdminToken() })
        .send({ reason: 'Zákaznice hlásí chybu v kartě' })
      expect({ status: requested.status, state: requested.body.state }).toEqual({ status: 201, state: 'pending' })
      expect((await api().get(CARD).set(platformAdminToken())).status).toBe(404)
      await api().post(grantUrl(APPROVE_PATH, requested.body.id)).set(asAdmin).send({ hours: 24 }).expect(200)
      const card = await api().get(CARD).set(platformAdminToken())
      expect({ status: card.status, support: card.body.viewer?.support }).toEqual({ status: 200, support: true })
      expect(await views()).toEqual([
        {
          kind: 'support_view',
          actorAccountId: accounts.platform,
          customerProfileId: EVA,
          supportGrantId: requested.body.id,
        },
      ])
      await api().post(grantUrl(SUPPORT_REVOKE_PATH, requested.body.id)).set(asAdmin).expect(200)
      expect((await api().get(CARD).set(platformAdminToken())).status).toBe(404)
    })
  })
})
