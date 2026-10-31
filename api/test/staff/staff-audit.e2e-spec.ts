import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { ActorKind } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { AuditService } from '../../src/audit/audit.service'
import { ADMIN_INVITATION_PATH, CENTRES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { INVITATION_PATH, STAFF_TAG } from '../../src/staff/config'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const STAFF = `/${STAFF_TAG}`
const JIH = CENTRE_IDS.jih
const SKRIPT = CENTRE_IDS.skript
const FIXTURE_STAFF: readonly TestUsername[] = [
  'test-reception',
  'test-reception-refund',
  'test-centre-admin',
  'test-invited-reception',
]
const INVITED_EMAIL = 'dana.nova@example.com'
const invitation = {
  firstName: 'Danuše',
  lastName: 'Nováčková',
  email: INVITED_EMAIL,
  role: 'reception',
  canRefund: true,
  canExport: false,
}

/**
 * Centre administration T1 (design §2.3, ADM-2, the accounts-sign-in binding note): every staff write leaves an entry of
 * roles, permissions and ids, in the same database step as the change, and never a name or an e-mail.
 */
describe('Staff audit entries', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccount: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccount = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    const subjects = FIXTURE_STAFF.map((username) => TEST_IDENTITIES[username].subject)
    await db.staffMember.deleteMany({ where: { userAccount: { keycloakSubject: { notIn: subjects } } } })
    const realmSubjects = Object.values(TEST_IDENTITIES).map((identity) => identity.subject)
    await db.userAccount.deleteMany({ where: { keycloakSubject: { notIn: realmSubjects } } })
    await seedIdentities(db)
    keycloakAdminFake.reset()
    for (const centreId of [JIH, SKRIPT]) await inCentre(db, centreId, (tx) => tx.auditLogEntry.deleteMany())
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  const entriesAt = (centreId: string) =>
    inCentre(db, centreId, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'StaffMember' },
        orderBy: { id: 'asc' },
        select: {
          centreId: true,
          actorKind: true,
          actorAccountId: true,
          entityId: true,
          oldValues: true,
          newValues: true,
        },
      }),
    )
  /** What the centre's admin leaves on a member. */
  const byAdmin = (entityId: string, oldValues: unknown, newValues: unknown) => ({
    centreId: JIH,
    actorKind: ActorKind.staff,
    actorAccountId: adminAccount,
    entityId,
    oldValues,
    newValues,
  })
  const memberId = async (username: TestUsername) =>
    (
      await db.staffMember.findFirstOrThrow({
        where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
        select: { id: true },
      })
    ).id
  const patch = (id: string, body: object) =>
    api()
      .patch(centreUrl('jih', `${STAFF}/${id}`))
      .set(admin())
      .send(body)
  const invite = () => api().post(centreUrl('jih', STAFF)).set(admin()).send(invitation)

  describe('[POST] /staff', () => {
    it('writes a created entry with the role and the permissions, and no name or e-mail', async () => {
      const res = await invite()
      expect(res.status).toBe(201)
      const entries = await entriesAt(JIH)
      expect(entries).toEqual([byAdmin(res.body.id, null, { role: 'reception', canRefund: true, canExport: false })])
      const stored = JSON.stringify(entries)
      for (const personal of ['Danuše', 'Nováčková', INVITED_EMAIL, '@']) expect(stored).not.toContain(personal)
    })

    it('writes a changed entry for a reactivation, even with the same role and permissions', async () => {
      const id = await memberId('test-reception')
      await db.staffMember.update({ where: { id }, data: { deactivatedAt: new Date() } })
      const res = await api()
        .post(centreUrl('jih', STAFF))
        .set(admin())
        .send({ ...invitation, email: TEST_IDENTITIES['test-reception'].email, canRefund: false })
      expect(res.status).toBe(201)
      expect(await entriesAt(JIH)).toEqual([byAdmin(id, { deactivated: true }, { deactivated: false })])
    })

    it('writes the new values of a reactivation that also changes the grant', async () => {
      const id = await memberId('test-reception')
      await db.staffMember.update({ where: { id }, data: { deactivatedAt: new Date() } })
      await api()
        .post(centreUrl('jih', STAFF))
        .set(admin())
        .send({ ...invitation, email: TEST_IDENTITIES['test-reception'].email, role: 'centre_admin' })
        .expect(201)
      expect(await entriesAt(JIH)).toEqual([
        byAdmin(
          id,
          { role: 'reception', canRefund: false, deactivated: true },
          { role: 'centre_admin', canRefund: true, deactivated: false },
        ),
      ])
    })

    it('writes nothing when the invitation is refused', async () => {
      const res = await api()
        .post(centreUrl('jih', STAFF))
        .set(admin())
        .send({ ...invitation, email: TEST_IDENTITIES['test-reception'].email })
      expect(res.status).toBe(409)
      expect(await entriesAt(JIH)).toEqual([])
    })

    it('rolls the entry and the membership back together when the step fails', async () => {
      const audit = app.get(AuditService)
      const record = audit.record.bind(audit)
      const failing = jest.spyOn(audit, 'record').mockImplementation(async (tx, change) => {
        await record(tx, change)
        throw new Error('The step fails after its entry.')
      })
      try {
        expect((await invite()).status).toBe(500)
      } finally {
        failing.mockRestore()
      }
      expect(await entriesAt(JIH)).toEqual([])
      expect(await db.staffMember.count({ where: { centreId: JIH, userAccount: { email: INVITED_EMAIL } } })).toBe(0)
    })
  })

  describe('[PATCH] /staff/:staffMemberId', () => {
    it.each([
      ['role', { role: 'centre_admin' }, { role: 'reception' }, { role: 'centre_admin' }],
      ['canRefund', { canRefund: true }, { canRefund: false }, { canRefund: true }],
      ['canExport', { canExport: true }, { canExport: false }, { canExport: true }],
      ['deactivated', { deactivated: true }, { deactivated: false }, { deactivated: true }],
    ])('writes the old and the new value of %s, and nothing else', async (_field, body, oldValues, newValues) => {
      const id = await memberId('test-reception')
      expect((await patch(id, body)).status).toBe(200)
      expect(await entriesAt(JIH)).toEqual([byAdmin(id, oldValues, newValues)])
    })

    it('writes both ways of a deactivation', async () => {
      const id = await memberId('test-reception')
      await patch(id, { deactivated: true }).expect(200)
      await patch(id, { deactivated: false }).expect(200)
      expect(await entriesAt(JIH)).toEqual([
        byAdmin(id, { deactivated: false }, { deactivated: true }),
        byAdmin(id, { deactivated: true }, { deactivated: false }),
      ])
    })

    it('writes no entry for a change that changes nothing', async () => {
      const id = await memberId('test-reception')
      expect(
        (await patch(id, { role: 'reception', canRefund: false, canExport: false, deactivated: false })).status,
      ).toBe(200)
      expect(await entriesAt(JIH)).toEqual([])
    })

    it('writes nothing when the change is refused', async () => {
      const own = await memberId('test-centre-admin')
      expect((await patch(own, { role: 'reception' })).status).toBe(409)
      expect(await entriesAt(JIH)).toEqual([])
    })

    it('rolls the entry and the change back together when the step fails', async () => {
      const id = await memberId('test-reception')
      const audit = app.get(AuditService)
      const record = audit.record.bind(audit)
      const failing = jest.spyOn(audit, 'record').mockImplementation(async (tx, change) => {
        await record(tx, change)
        throw new Error('The step fails after its entry.')
      })
      try {
        expect((await patch(id, { canExport: true })).status).toBe(500)
      } finally {
        failing.mockRestore()
      }
      expect(await entriesAt(JIH)).toEqual([])
      expect(await db.staffMember.findUniqueOrThrow({ where: { id } })).toMatchObject({ canExport: false })
    })
  })

  describe('[POST] /staff/:staffMemberId/invitation', () => {
    const resend = (id: string) =>
      api()
        .post(centreUrl('jih', `${STAFF}/${id}/${INVITATION_PATH}`))
        .set(admin())

    it('writes one entry that says the invitation went out again', async () => {
      const id = await memberId('test-invited-reception')
      expect((await resend(id)).status).toBe(204)
      expect(await entriesAt(JIH)).toEqual([byAdmin(id, { invitationResent: null }, { invitationResent: true })])
    })

    it('writes no entry when Keycloak fails or the minute is not over', async () => {
      const id = await memberId('test-invited-reception')
      keycloakAdminFake.failSetupEmail = true
      expect((await resend(id)).status).toBe(503)
      expect(await entriesAt(JIH)).toEqual([])
      keycloakAdminFake.failSetupEmail = false
      await resend(id).expect(204)
      expect((await resend(id)).status).toBe(429)
      expect(await entriesAt(JIH)).toHaveLength(1)
    })
  })

  describe('the platform inviting a first admin (design §13.10)', () => {
    const inviteAdmin = (email: string) =>
      api()
        .post(`/${PLATFORM_TAG}/${CENTRES_PATH}/${SKRIPT}/${ADMIN_INVITATION_PATH}`)
        .set({ Host: platformHost, ...platformAdminToken() })
        .send({ email })

    afterEach(async () => {
      await db.staffMember.deleteMany({ where: { centreId: SKRIPT } })
    })

    it("is in the centre's log under the platform, for the invitation and for its resend", async () => {
      const email = 'skript-admin@example.com'
      const platformAccount = await accountIdOf(db, 'test-platform-admin')
      await inviteAdmin(email).expect(204)
      const member = await db.staffMember.findFirstOrThrow({ where: { centreId: SKRIPT }, select: { id: true } })
      const byPlatform = (oldValues: unknown, newValues: unknown) => ({
        centreId: SKRIPT,
        actorKind: ActorKind.platform_admin,
        actorAccountId: platformAccount,
        entityId: member.id,
        oldValues,
        newValues,
      })
      expect(await entriesAt(SKRIPT)).toEqual([
        byPlatform(null, { role: 'centre_admin', canRefund: true, canExport: true }),
      ])

      await db.staffMember.update({ where: { id: member.id }, data: { invitationSentAt: null } })
      await inviteAdmin(email).expect(204)
      expect(await entriesAt(SKRIPT)).toEqual([
        byPlatform(null, { role: 'centre_admin', canRefund: true, canExport: true }),
        byPlatform({ invitationResent: null }, { invitationResent: true }),
      ])
      expect(JSON.stringify(await entriesAt(SKRIPT))).not.toContain(email)
    })
  })
})
