import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import request from 'supertest'

import { ActorKind } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PENDING_INVITED_AT, seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ADMIN_TWO_FACTOR_RESET_PATH, CENTRES_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { INVITATION_PATH, STAFF_TAG, TWO_FACTOR_RESET_PATH } from '../../src/staff/config'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SKRIPT = CENTRE_IDS.skript
const STAFF = `/${STAFF_TAG}`
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const JIH_ORIGIN = `http://jih.${TEST_BASE_DOMAIN}/`
/** jih's seeded custom domain: the platform's link returns there. */
const JIH_DOMAIN_ORIGIN = 'http://sportcentrum-jih.test/'
const INVITATION_LIFESPAN_SECONDS = String(72 * 3_600)
const FIXTURE_STAFF: readonly TestUsername[] = [
  'test-reception',
  'test-reception-refund',
  'test-centre-admin',
  'test-invited-reception',
]
const TARGET: TestUsername = 'test-reception'
const TARGET_SUBJECT = TEST_IDENTITIES[TARGET].subject
const ADMIN_SUBJECT = TEST_IDENTITIES['test-centre-admin'].subject
const RATE_LIMITED = {
  statusCode: 429,
  code: 'RATE_LIMITED',
  message: 'A setup e-mail was sent to this staff member less than a minute ago.',
}
const IDENTITY_UNAVAILABLE = { statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' }
/** The admin API calls of a reset, in order, for a user with OTP. */
const RESET_CALLS = [
  'GET /users/:id',
  'GET /users/:id/role-mappings/realm/composite',
  'GET /users/:id/credentials',
  'DELETE /users/:id/credentials/:credentialId',
  'POST /users/:id/logout',
  'PUT /users/:id/execute-actions-email',
]

/** Centre administration T3 (design §2.4, §11 T3, §11.1): a lost authenticator, reset by the admin or the platform. */
describe('Two-factor reset', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    // A case fires parallel requests: unlistened, supertest starts the server per request.
    await app.listen(0, '127.0.0.1')
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  beforeEach(async () => {
    const subjects = FIXTURE_STAFF.map((username) => TEST_IDENTITIES[username].subject)
    await db.staffMember.deleteMany({
      where: { centreId: { in: [JIH, SKRIPT] }, userAccount: { keycloakSubject: { notIn: subjects } } },
    })
    await seedIdentities(db)
    keycloakAdminFake.reset()
    const txHost = app.get(TransactionHost)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive()
    await inCentre(db, JIH, (tx) => tx.auditLogEntry.deleteMany())
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')
  const memberOf = (username: TestUsername, centreId: string = JIH) =>
    db.staffMember.findFirstOrThrow({
      where: { centreId, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
    })
  const resetUrl = (id: string) => centreUrl('jih', `${STAFF}/${id}/${TWO_FACTOR_RESET_PATH}`)
  const reset = (id: string) => api().post(resetUrl(id)).set(admin())
  const operations = () => keycloakAdminFake.calls.map((call) => call.operation)
  const fakeUser = (subject: string) => {
    const user = keycloakAdminFake.users.get(subject)
    if (!user) throw new Error(`No fake user ${subject}`)
    return user
  }
  const entries = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'StaffMember' },
        orderBy: { id: 'asc' },
        select: { actorKind: true, actorAccountId: true, entityId: true, oldValues: true, newValues: true },
      }),
    )
  const expectNothingHappened = async (id: string, before: { invitationSentAt: Date | null }) => {
    expect(fakeUser(TARGET_SUBJECT).credentials).toEqual(['password', 'otp'])
    expect(keycloakAdminFake.loggedOutUsers).toEqual([])
    expect(keycloakAdminFake.setupEmails).toEqual([])
    expect(await entries()).toEqual([])
    const after = await db.staffMember.findUniqueOrThrow({ where: { id } })
    expect(after.invitationSentAt).toEqual(before.invitationSentAt)
  }

  describe('[POST] /staff/{staffMemberId}/two-factor-reset', () => {
    describe('access (§11.1)', () => {
      it('is a centre_admin route, refused for reception with Refund and Export too', async () => {
        const { id } = await memberOf(TARGET)
        await expectStaffProtected(app, 'post', resetUrl(id), { minRole: StaffRoleEnum.CENTRE_ADMIN })
        const res = await api().post(resetUrl(id)).set(getAuthHeader('test-reception-refund'))
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'FORBIDDEN' })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it("answers 404 to another centre's staff and for another centre's member (XC-3)", async () => {
        const { id } = await memberOf(TARGET)
        const foreign = await api().post(resetUrl(id)).set(getAuthHeader('test-sever-reception'))
        expect({ status: foreign.status, code: foreign.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        const severMember = await memberOf('test-sever-admin', CENTRE_IDS.sever)
        await expectForeignCentre404(app, 'post', resetUrl(severMember.id))
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it("is out of support's reach: 404 with an active grant", async () => {
        const { id } = await memberOf(TARGET)
        await createSupportGrant(db, 'active')
        try {
          const res = await api().post(resetUrl(id)).set(platformAdminToken())
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        } finally {
          await deleteSupportGrants(db)
        }
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('answers 400 for a malformed id', async () => {
        const res = await api().post(resetUrl('not-a-uuid')).set(admin())
        expect(res.status).toBe(400)
      })
    })

    describe('the reset', () => {
      it('removes the OTP, ends the sessions, then sends the setup e-mail, with no transaction open', async () => {
        const { id } = await memberOf(TARGET)
        const res = await reset(id)
        expect(res.status).toBe(204)
        expect(res.body).toEqual({})
        expect(operations()).toEqual(RESET_CALLS)
        expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])
        expect(keycloakAdminFake.deletedCredentials).toEqual(['otp'])
        // The password stays: the link alone gets nobody in.
        expect(fakeUser(TARGET_SUBJECT).credentials).toEqual(['password'])
        expect(keycloakAdminFake.loggedOutUsers).toEqual([TARGET_SUBJECT])
        expect(keycloakAdminFake.setupEmails).toEqual([
          {
            userId: TARGET_SUBJECT,
            actions: ['CONFIGURE_TOTP'],
            clientId: 'test-web',
            redirectUri: JIH_ORIGIN,
            lifespan: INVITATION_LIFESPAN_SECONDS,
          },
        ])
      })

      it('removes the OTP and no other credential', async () => {
        const { id } = await memberOf(TARGET)
        const user = fakeUser(TARGET_SUBJECT)
        user.credentials = ['password', 'otp', 'webauthn']
        await reset(id).expect(204)
        expect(keycloakAdminFake.deletedCredentials).toEqual(['otp'])
        expect(user.credentials).toEqual(['password', 'webauthn'])
      })

      it('goes on for a member whose OTP is already gone: a second reset after an expired link', async () => {
        const { id } = await memberOf(TARGET)
        fakeUser(TARGET_SUBJECT).credentials = ['password']
        await reset(id).expect(204)
        expect(keycloakAdminFake.deletedCredentials).toEqual([])
        expect(keycloakAdminFake.loggedOutUsers).toEqual([TARGET_SUBJECT])
        expect(keycloakAdminFake.setupEmails).toHaveLength(1)
      })

      it('keeps the membership active and records who claimed the slot', async () => {
        const before = await memberOf(TARGET)
        await reset(before.id).expect(204)
        const after = await memberOf(TARGET)
        expect(after.activatedAt).toEqual(before.activatedAt)
        expect(after.deactivatedAt).toBeNull()
        expect(after.role).toBe(before.role)
        expect(after.invitationSentAt?.getTime()).toBeGreaterThan(before.invitationSentAt?.getTime() ?? 0)
        expect(after.updatedBy).toBe(await accountIdOf(db, 'test-centre-admin'))
      })
    })

    describe('refusals', () => {
      it('refuses the own membership with 409 OWN_ACCESS_CHANGE, before any Keycloak call', async () => {
        const { id } = await memberOf('test-centre-admin')
        const res = await reset(id)
        expect(res.status).toBe(409)
        expect(res.body).toEqual({
          statusCode: 409,
          code: 'OWN_ACCESS_CHANGE',
          message: 'You cannot reset your own two-factor sign-in.',
        })
        expect(keycloakAdminFake.calls).toEqual([])
        expect(fakeUser(ADMIN_SUBJECT).credentials).toEqual(['password', 'otp'])
        expect(await entries()).toEqual([])
      })

      it('answers 404 for an unknown member and for a deactivated one', async () => {
        await reset(UNKNOWN_ID).expect(404)
        const { id } = await memberOf(TARGET)
        await db.staffMember.update({ where: { id }, data: { deactivatedAt: new Date() } })
        const res = await reset(id)
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
        expect(keycloakAdminFake.calls).toEqual([])
        expect(await entries()).toEqual([])
      })

      it('refuses a member who never activated with 409 STAFF_NOT_ACTIVATED: the invitation is the way back', async () => {
        const { id } = await memberOf('test-invited-reception')
        const res = await reset(id)
        expect(res.status).toBe(409)
        expect(res.body).toEqual({
          statusCode: 409,
          code: 'STAFF_NOT_ACTIVATED',
          message: 'This staff member has not signed in with two factors yet.',
        })
        expect(keycloakAdminFake.calls).toEqual([])
        expect((await memberOf('test-invited-reception')).invitationSentAt).toEqual(PENDING_INVITED_AT)
      })

      for (const [how, holds] of [
        ['directly', { realmRoles: ['platform_admin'] }],
        ['through a group', { inheritedRoles: ['platform_admin'] }],
      ] as const) {
        it(`never reaches a platform admin holding the role ${how}: 409, slot released, account untouched`, async () => {
          const before = await memberOf(TARGET)
          Object.assign(fakeUser(TARGET_SUBJECT), holds)
          const res = await reset(before.id)
          expect(res.status).toBe(409)
          expect(res.body).toEqual({
            statusCode: 409,
            code: 'STAFF_TWO_FACTOR_RESET_REFUSED',
            message: 'The two-factor sign-in of a platform admin cannot be reset.',
          })
          expect(operations()).toEqual(RESET_CALLS.slice(0, 2))
          await expectNothingHappened(before.id, before)
          expect((await memberOf(TARGET)).updatedBy).toBe(before.updatedBy)
        })
      }

      it('refuses a disabled account with 409 before deleting anything, and releases the slot', async () => {
        const before = await memberOf(TARGET)
        fakeUser(TARGET_SUBJECT).enabled = false
        const res = await reset(before.id)
        expect(res.status).toBe(409)
        expect(res.body.code).toBe('STAFF_ACCOUNT_DISABLED')
        await expectNothingHappened(before.id, before)
      })
    })

    describe('one a minute (the invitation slot)', () => {
      it('answers 429 RATE_LIMITED to a second press, sending one mail', async () => {
        const { id } = await memberOf(TARGET)
        await reset(id).expect(204)
        const calls = keycloakAdminFake.calls.length
        const res = await reset(id)
        expect(res.status).toBe(429)
        expect(res.body).toEqual(RATE_LIMITED)
        expect(keycloakAdminFake.calls).toHaveLength(calls)
        expect(keycloakAdminFake.setupEmails).toHaveLength(1)
        expect(await entries()).toHaveLength(1)
      })

      it('is one slot with the invitation: a resend a moment before takes it', async () => {
        const { id } = await memberOf(TARGET)
        await db.staffMember.update({ where: { id }, data: { invitationSentAt: new Date() } })
        const res = await reset(id)
        expect(res.status).toBe(429)
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('sends one mail when two admins press at once', async () => {
        const { id } = await memberOf(TARGET)
        const answers = await Promise.all([reset(id), reset(id)])
        expect(answers.map((res) => res.status).sort((a, b) => a - b)).toEqual([204, 429])
        expect(keycloakAdminFake.setupEmails).toHaveLength(1)
        expect(await entries()).toHaveLength(1)
      })

      it('opens again after a minute', async () => {
        const { id } = await memberOf(TARGET)
        await reset(id).expect(204)
        await db.staffMember.update({ where: { id }, data: { invitationSentAt: new Date(Date.now() - 61_000) } })
        await reset(id).expect(204)
        expect(keycloakAdminFake.setupEmails).toHaveLength(2)
      })
    })

    describe('a Keycloak failure: 503, the slot released, nothing audited', () => {
      const failing: [string, () => void, string[]][] = [
        [
          'everything down',
          () => {
            keycloakAdminFake.down = true
          },
          [],
        ],
        [
          'the logout',
          () => {
            keycloakAdminFake.failLogout = true
          },
          ['otp'],
        ],
        [
          'the e-mail',
          () => {
            keycloakAdminFake.failSetupEmail = true
          },
          ['otp'],
        ],
      ]
      for (const [what, fail, deleted] of failing) {
        it(`when ${what} fails, and a retry at once succeeds`, async () => {
          const before = await memberOf(TARGET)
          fail()
          const res = await reset(before.id)
          expect(res.status).toBe(503)
          expect(res.body).toEqual(IDENTITY_UNAVAILABLE)
          expect(keycloakAdminFake.deletedCredentials).toEqual(deleted)
          expect(keycloakAdminFake.setupEmails).toEqual([])
          expect(await entries()).toEqual([])
          const released = await memberOf(TARGET)
          expect(released.invitationSentAt).toEqual(before.invitationSentAt)
          expect(released.updatedBy).toBe(before.updatedBy)

          keycloakAdminFake.down = false
          keycloakAdminFake.failLogout = false
          keycloakAdminFake.failSetupEmail = false
          await reset(before.id).expect(204)
          expect(keycloakAdminFake.setupEmails).toHaveLength(1)
          expect(await entries()).toHaveLength(1)
        })
      }

      it('releases the slot of a user Keycloak no longer knows: 404', async () => {
        const before = await memberOf(TARGET)
        keycloakAdminFake.users.delete(TARGET_SUBJECT)
        await reset(before.id).expect(404)
        expect((await memberOf(TARGET)).invitationSentAt).toEqual(before.invitationSentAt)
        expect(await entries()).toEqual([])
      })
    })

    describe('the audit entry', () => {
      it('is one non-state entry after success, holding no name or e-mail', async () => {
        const { id } = await memberOf(TARGET)
        // The entry is written after the last Keycloak call: nothing yet while the e-mail goes out.
        let entriesDuringMail: number | null = null
        keycloakAdminFake.txProbe = () => false
        keycloakAdminFake.beforeCall = async (operation) => {
          if (operation === 'PUT /users/:id/execute-actions-email') entriesDuringMail = (await entries()).length
        }
        await reset(id).expect(204)
        expect(entriesDuringMail).toBe(0)
        const written = await entries()
        expect(written).toEqual([
          {
            actorKind: ActorKind.staff,
            actorAccountId: await accountIdOf(db, 'test-centre-admin'),
            entityId: id,
            oldValues: { twoFactorReset: null },
            newValues: { twoFactorReset: true },
          },
        ])
        expect(JSON.stringify(written)).not.toContain(TEST_IDENTITIES[TARGET].email)
      })

      it("stays with the centre that did it, though the identity's OTP is one", async () => {
        const { id } = await memberOf(TARGET)
        await reset(id).expect(204)
        const atSever = await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.auditLogEntry.count({ where: { centreId: CENTRE_IDS.sever, entityType: 'StaffMember', entityId: id } }),
        )
        expect(atSever).toBe(0)
        expect(await entries()).toHaveLength(1)
      })
    })

    it('does not change the resend: the invitation route still answers its own limit', async () => {
      const { id } = await memberOf('test-invited-reception')
      const url = centreUrl('jih', `${STAFF}/${id}/${INVITATION_PATH}`)
      await api().post(url).set(admin()).expect(204)
      const res = await api().post(url).set(admin())
      expect(res.status).toBe(429)
      expect(res.body.message).toBe('An invitation was sent to this staff member less than a minute ago.')
    })
  })

  describe('[POST] /platform/centres/{centreId}/admin-two-factor-reset', () => {
    const url = (centreId: string = JIH) =>
      `/${PLATFORM_TAG}/${CENTRES_PATH}/${centreId}/${ADMIN_TWO_FACTOR_RESET_PATH}`
    const asPlatform = () => ({ Host: platformHost, ...platformAdminToken() })
    const adminEmail = TEST_IDENTITIES['test-centre-admin'].email
    const resetAdmin = (email: string = adminEmail, centreId: string = JIH) =>
      api().post(url(centreId)).set(asPlatform()).send({ email })

    describe('access (§11.1)', () => {
      it('answers 401 without a token and with a garbage one', async () => {
        for (const auth of [{}, { Authorization: 'Bearer garbage' }]) {
          const res = await api()
            .post(url())
            .set({ Host: platformHost, ...auth })
            .send({ email: adminEmail })
          expect(res.status).toBe(401)
        }
      })

      it('answers the unknown-route 404 to a centre admin on the platform host', async () => {
        const res = await api()
          .post(url())
          .set({ Host: platformHost, ...admin() })
          .send({ email: adminEmail })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('answers 403 TWO_FACTOR_REQUIRED to a platform admin without 2FA', async () => {
        const res = await api()
          .post(url())
          .set({ Host: platformHost, ...platformAdminToken({ twoFactor: false }) })
          .send({ email: adminEmail })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('answers 404 on a centre host, even to a platform admin', async () => {
        const res = await api()
          .post(url())
          .set({ Host: `jih.${TEST_BASE_DOMAIN}`, ...platformAdminToken() })
          .send({ email: adminEmail })
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        expect(fakeUser(ADMIN_SUBJECT).credentials).toEqual(['password', 'otp'])
      })

      it('answers 400 for a missing or malformed e-mail, an unknown field and a malformed centre id', async () => {
        const bodies = [{}, { email: 'nope' }, { email: adminEmail, staffMemberId: UNKNOWN_ID }]
        for (const body of bodies) {
          await api().post(url()).set(asPlatform()).send(body).expect(400)
        }
        await api().post(url('not-a-uuid')).set(asPlatform()).send({ email: adminEmail }).expect(400)
        expect(keycloakAdminFake.setupEmails).toEqual([])
      })
    })

    it('resets the sole admin by e-mail (any case), linking back to the centre, in the same order', async () => {
      const res = await resetAdmin(adminEmail.toUpperCase())
      expect(res.status).toBe(204)
      const resetCalls = operations().slice(-RESET_CALLS.length)
      expect(resetCalls).toEqual(RESET_CALLS)
      expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])
      expect(fakeUser(ADMIN_SUBJECT).credentials).toEqual(['password'])
      expect(keycloakAdminFake.loggedOutUsers).toEqual([ADMIN_SUBJECT])
      expect(keycloakAdminFake.setupEmails).toEqual([
        expect.objectContaining({ userId: ADMIN_SUBJECT, actions: ['CONFIGURE_TOTP'], redirectUri: JIH_DOMAIN_ORIGIN }),
      ])
    })

    it("is in the centre's log under the platform", async () => {
      await resetAdmin().expect(204)
      const { id } = await memberOf('test-centre-admin')
      expect(await entries()).toEqual([
        {
          actorKind: ActorKind.platform_admin,
          actorAccountId: await accountIdOf(db, 'test-platform-admin'),
          entityId: id,
          oldValues: { twoFactorReset: null },
          newValues: { twoFactorReset: true },
        },
      ])
    })

    it('answers 404 for an e-mail that is no active centre admin here, with no Keycloak call', async () => {
      const wrong = [
        'nobody@example.com',
        // Staff here, but no admin.
        TEST_IDENTITIES[TARGET].email,
        // An admin, but of another centre.
        TEST_IDENTITIES['test-sever-admin'].email,
      ]
      for (const email of wrong) {
        const res = await resetAdmin(email)
        expect(res.status).toBe(404)
        expect(res.body).toEqual({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'This centre has no active centre admin with this e-mail address.',
        })
      }
      expect(keycloakAdminFake.calls).toEqual([])
      expect(await entries()).toEqual([])
    })

    it('answers 404 for a deactivated admin and for an unknown centre', async () => {
      const { id } = await memberOf('test-centre-admin')
      await db.staffMember.update({ where: { id }, data: { deactivatedAt: new Date() } })
      await resetAdmin().expect(404)
      await resetAdmin(adminEmail, UNKNOWN_ID).expect(404)
      expect(keycloakAdminFake.setupEmails).toEqual([])
    })

    it('answers 409 STAFF_NOT_ACTIVATED for a pending admin: the invitation is the way back', async () => {
      const { id } = await memberOf('test-centre-admin')
      await db.staffMember.update({ where: { id }, data: { activatedAt: null } })
      const res = await resetAdmin()
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('STAFF_NOT_ACTIVATED')
      expect(fakeUser(ADMIN_SUBJECT).credentials).toEqual(['password', 'otp'])
    })

    it('never reaches a platform admin who is also a centre admin (reset boundary), nor the caller', async () => {
      const email = TEST_IDENTITIES['test-platform-admin'].email
      const account = await accountIdOf(db, 'test-platform-admin')
      const otherAdmin = keycloakAdminFake.addUser({
        email: 'other-platform@example.com',
        emailVerified: true,
        credentials: ['password', 'otp'],
        realmRoles: ['platform_admin'],
      })
      const otherAccount = await db.userAccount.create({
        data: { keycloakSubject: otherAdmin.id, email: otherAdmin.email },
      })
      const memberData = {
        centreId: SKRIPT,
        role: 'centre_admin' as const,
        activatedAt: new Date(),
        updatedBy: account,
      }
      await db.staffMember.createMany({
        data: [
          { ...memberData, userAccountId: account },
          { ...memberData, userAccountId: otherAccount.id },
        ],
      })
      try {
        const own = await resetAdmin(email, SKRIPT)
        expect(own.status).toBe(409)
        expect(own.body.code).toBe('OWN_ACCESS_CHANGE')
        const other = await resetAdmin(otherAdmin.email, SKRIPT)
        expect(other.status).toBe(409)
        expect(other.body.code).toBe('STAFF_TWO_FACTOR_RESET_REFUSED')
        expect(otherAdmin.credentials).toEqual(['password', 'otp'])
        expect(keycloakAdminFake.loggedOutUsers).toEqual([])
      } finally {
        await db.staffMember.deleteMany({ where: { centreId: SKRIPT } })
        await db.userAccount.delete({ where: { id: otherAccount.id } })
      }
    })

    it('answers 429 to a second press and 503 when Keycloak is down', async () => {
      await resetAdmin().expect(204)
      expect((await resetAdmin()).status).toBe(429)
      const { id } = await memberOf('test-centre-admin')
      await db.staffMember.update({ where: { id }, data: { invitationSentAt: null } })
      keycloakAdminFake.down = true
      const res = await resetAdmin()
      expect(res.status).toBe(503)
      expect(res.body).toEqual(IDENTITY_UNAVAILABLE)
      expect(await entries()).toHaveLength(1)
    })
  })
})
