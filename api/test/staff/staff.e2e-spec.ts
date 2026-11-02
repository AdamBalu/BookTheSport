import { Controller, Get, INestApplication, Module } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PENDING_INVITED_AT, seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { KeycloakAdminModule } from '../../src/apis/keycloak-admin/keycloak-admin.module'
import { KeycloakAdminService } from '../../src/apis/keycloak-admin/keycloak-admin.service'
import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { INVITATION_PATH, STAFF_TAG } from '../../src/staff/config'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const STAFF = `/${STAFF_TAG}`
const JIH_HOST = `jih.${TEST_BASE_DOMAIN}`
/** PUBLIC_WEB_SCHEME in test/config/.env.test, no PUBLIC_WEB_PORT. */
const JIH_ORIGIN = `http://${JIH_HOST}/`
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const TX_PROBE = 'keycloak-tx-probe'
const FIXTURE_STAFF: readonly TestUsername[] = [
  'test-reception',
  'test-reception-refund',
  'test-centre-admin',
  'test-invited-reception',
]
const INVITED_AT = '2026-10-28T10:00:00.000Z'
const SIGNED_IN_AT = '2026-10-29T07:30:00.000Z'
const INVITATION_LIFESPAN_SECONDS = String(72 * 3_600)

/** Spec-local control for the transaction probe: a Keycloak call made inside an ordinary request transaction. */
@Access.staff(StaffRoleEnum.CENTRE_ADMIN)
@Needs.core()
@Controller(TX_PROBE)
class KeycloakTxProbeController {
  constructor(private readonly keycloak: KeycloakAdminService) {}

  @Get()
  async probe(): Promise<string> {
    await this.keycloak.getUser(TEST_IDENTITIES['test-reception'].subject)
    return 'called'
  }
}

@Module({ imports: [KeycloakAdminModule], controllers: [KeycloakTxProbeController] })
class KeycloakTxProbeModule {}

const invitation = {
  firstName: 'Eva',
  lastName: 'Nová',
  email: 'Eva.Nova@Example.com',
  role: 'reception',
  canRefund: true,
  canExport: false,
}

/** The four seeded jih members as GET /staff answers them (ordered by e-mail). */
const seededMember = (username: TestUsername, lastName: string, extra: Record<string, unknown>) => ({
  id: expect.any(String),
  firstName: 'Test' as string | null,
  lastName: lastName as string | null,
  email: TEST_IDENTITIES[username].email,
  accountErased: false,
  role: 'reception',
  canRefund: false,
  canExport: false,
  twoFactorActive: true,
  lastSignInAt: SIGNED_IN_AT,
  invitationSentAt: INVITED_AT,
  deactivatedAt: null,
  ...extra,
})

const SEEDED = {
  centreAdmin: seededMember('test-centre-admin', 'CentreAdmin', {
    role: 'centre_admin',
    canRefund: true,
    canExport: true,
  }),
  // Not signed in with 2FA here yet: no names shown (GDPR, review of T5).
  invited: seededMember('test-invited-reception', 'InvitedReception', {
    firstName: null,
    lastName: null,
    twoFactorActive: false,
    lastSignInAt: null,
    invitationSentAt: PENDING_INVITED_AT.toISOString(),
  }),
  receptionRefund: seededMember('test-reception-refund', 'ReceptionRefund', { canRefund: true, canExport: true }),
  reception: seededMember('test-reception', 'Reception', {}),
}
/** `test-reception-…` sorts before `test-reception@…`. */
const SEEDED_LIST = [SEEDED.centreAdmin, SEEDED.invited, SEEDED.receptionRefund, SEEDED.reception]

describe('StaffController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp({ imports: [KeycloakTxProbeModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  beforeEach(async () => {
    // Back to the fixture: only the seeded members, as seeded (the seed resets their rows).
    const subjects = FIXTURE_STAFF.map((username) => TEST_IDENTITIES[username].subject)
    await db.staffMember.deleteMany({ where: { userAccount: { keycloakSubject: { notIn: subjects } } } })
    // The fake Keycloak forgets the users invited by a test: so does the mirror.
    const realmSubjects = Object.values(TEST_IDENTITIES).map((identity) => identity.subject)
    await db.userAccount.deleteMany({ where: { keycloakSubject: { notIn: realmSubjects } } })
    await seedIdentities(db)
    keycloakAdminFake.reset()
    const txHost = app.get(TransactionHost)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const admin = () => getAuthHeader('test-centre-admin')
  const accountOf = (username: TestUsername) =>
    db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: TEST_IDENTITIES[username].subject } })
  const memberOf = async (username: TestUsername) => {
    const account = await accountOf(username)
    return db.staffMember.findUniqueOrThrow({
      where: { centreId_userAccountId: { centreId: CENTRE_IDS.jih, userAccountId: account.id } },
    })
  }
  const member = (id: string) => `${STAFF}/${id}`
  const invitationOf = (id: string) => `${STAFF}/${id}/${INVITATION_PATH}`
  /** Every admin API call ran with no database transaction open (design §9 T5, ADR-0021 draft). */
  const expectNoTransactionDuringKeycloakCalls = () => {
    expect(keycloakAdminFake.calls.length).toBeGreaterThan(0)
    expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])
  }

  describe('the transaction probe', () => {
    it('sees the request transaction when a Keycloak call is made inside one (control)', async () => {
      await api()
        .get(jih(`/${TX_PROBE}`))
        .set(admin())
        .expect(200)
      expect(keycloakAdminFake.calls).toEqual([{ operation: 'GET /users/:id', txActive: true }])
    })
  })

  describe('[GET] /staff', () => {
    it('is a centre_admin route (401, 404 customer / platform admin, 403 without 2FA, 403 reception)', async () => {
      await expectStaffProtected(app, 'get', jih(STAFF), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('answers 404 to the jih admin at another centre (XC-3)', async () => {
      const res = await api().get(centreUrl('sever', STAFF)).set(admin())
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'Cannot GET /c/sever/staff' })
    })

    it('lists the members of the centre in a paginated envelope (no Keycloak subject exposed)', async () => {
      const res = await api().get(jih(STAFF)).set(admin())
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ data: SEEDED_LIST, pageSize: 50, pageNumber: 0, pageCount: 1, total: 4 })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('pages', async () => {
      const res = await api()
        .get(jih(`${STAFF}?pageSize=3&pageNumber=1`))
        .set(admin())
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ data: [SEEDED.reception], pageSize: 3, pageNumber: 1, pageCount: 2, total: 4 })
    })

    it('rejects an invalid page size and unknown query parameters', async () => {
      const res = await api()
        .get(jih(`${STAFF}?pageSize=0&centreId=${CENTRE_IDS.sever}`))
        .set(admin())
      expect(res.status).toBe(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: ['property centreId should not exist', 'pageSize must not be less than 1'],
      })
    })
  })

  describe('[POST] /staff', () => {
    it('is a centre_admin route', async () => {
      await expectStaffProtected(app, 'post', jih(STAFF), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('invites a new person: Keycloak user, role staff, membership, setup e-mail (no transaction open)', async () => {
      const res = await api().post(STAFF).set('Host', JIH_HOST).set(admin()).send(invitation)
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        id: expect.any(String),
        firstName: 'Eva',
        lastName: 'Nová',
        email: 'eva.nova@example.com',
        accountErased: false,
        role: 'reception',
        canRefund: true,
        canExport: false,
        twoFactorActive: false,
        lastSignInAt: null,
        invitationSentAt: expect.any(String),
        deactivatedAt: null,
      })

      const user = keycloakAdminFake.findByEmail('eva.nova@example.com')
      expect(user).toMatchObject({ emailVerified: false, firstName: 'Eva', lastName: 'Nová', realmRoles: ['staff'] })
      expect(keycloakAdminFake.setupEmails).toEqual([
        {
          userId: user?.id,
          actions: ['UPDATE_PASSWORD', 'CONFIGURE_TOTP', 'VERIFY_EMAIL'],
          clientId: 'test-web',
          redirectUri: JIH_ORIGIN,
          lifespan: INVITATION_LIFESPAN_SECONDS,
        },
      ])
      expect(keycloakAdminFake.calls.map((call) => call.operation)).toEqual([
        'GET /users',
        'POST /users',
        'GET /users/:id/role-mappings/realm/available',
        'POST /users/:id/role-mappings/realm',
        // Granted again after the membership commit (ADR-0035 draft): already held, so read only.
        'GET /users/:id/role-mappings/realm/available',
        'GET /users/:id/role-mappings/realm/composite',
        'PUT /users/:id/execute-actions-email',
      ])
      expectNoTransactionDuringKeycloakCalls()

      const account = await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: user?.id } })
      expect(account).toMatchObject({ email: 'eva.nova@example.com', firstName: 'Eva', lastName: 'Nová' })
      const row = await db.staffMember.findUniqueOrThrow({ where: { id: res.body.id } })
      expect(row).toMatchObject({
        centreId: CENTRE_IDS.jih,
        userAccountId: account.id,
        role: 'reception',
        activatedAt: null,
        updatedBy: (await accountOf('test-centre-admin')).id,
      })
      expect(row.invitationSentAt?.toISOString()).toBe(res.body.invitationSentAt)
    })

    it('fetches the service-account token once (client_credentials, asserted by the mock) and reuses it', async () => {
      // A fresh app: the suite's app cached its token in an earlier test.
      const fresh = await createTestApp()
      try {
        await seedIdentities(await seedTestCentres(fresh))
        for (const email of ['first@example.com', 'second@example.com']) {
          await request(fresh.getHttpServer())
            .post(STAFF)
            .set('Host', JIH_HOST)
            .set(admin())
            .send({ ...invitation, email })
            .expect(201)
        }
        expect(keycloakAdminFake.tokenRequests).toBe(1)
      } finally {
        await fresh.close()
      }
    })

    it('reuses the Keycloak user of an existing customer, who keeps the customer profile (Review Focus 4)', async () => {
      const customer = await accountOf('test-customer')
      const res = await api()
        .post(STAFF)
        .set('Host', JIH_HOST)
        .set(admin())
        .send({ ...invitation, firstName: 'Jana', lastName: 'Nováková', email: 'Test-Customer@Example.com' })
      expect(res.status).toBe(201)
      // The names the admin typed, never the ones the account registered (GDPR, review of T5).
      expect(res.body).toMatchObject({ firstName: 'Jana', lastName: 'Nováková', email: 'test-customer@example.com' })

      expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain('POST /users')
      expect(keycloakAdminFake.users.get(TEST_IDENTITIES['test-customer'].subject)?.realmRoles).toEqual(['staff'])
      // Verified, with a password: only the OTP set-up.
      expect(keycloakAdminFake.setupEmails.map((mail) => mail.actions)).toEqual([['CONFIGURE_TOTP']])
      expectNoTransactionDuringKeycloakCalls()

      expect(await db.userAccount.count({ where: { email: 'test-customer@example.com' } })).toBe(1)
      // The existing mirror keeps its own names: the typed ones are never written into it.
      expect(await accountOf('test-customer')).toMatchObject({ firstName: 'Test', lastName: 'Customer' })
      const listed = await api().get(jih(STAFF)).set(admin())
      expect(listed.body.data).toContainEqual(
        expect.objectContaining({ id: res.body.id, firstName: null, lastName: null, twoFactorActive: false }),
      )
      expect(await memberOf('test-customer')).toMatchObject({ id: res.body.id, userAccountId: customer.id })
      const profiles = await db.customerProfile.findMany({
        where: { userAccountId: customer.id },
        select: { centreId: true },
        orderBy: { centreId: 'asc' },
      })
      expect(profiles).toEqual([{ centreId: CENTRE_IDS.jih }, { centreId: CENTRE_IDS.sever }])
    })

    it('distrusts every credential of an existing account whose e-mail was never verified (T1)', async () => {
      const user = keycloakAdminFake.addUser({
        email: 'unverified@example.com',
        firstName: 'Un',
        lastName: 'Verified',
        credentials: ['otp', 'password'],
      })
      const res = await api()
        .post(STAFF)
        .set('Host', JIH_HOST)
        .set(admin())
        .send({ ...invitation, email: 'unverified@example.com' })
      expect(res.status).toBe(201)
      expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain('POST /users')
      // Deleted password first, both before the role grant.
      expect(keycloakAdminFake.deletedCredentials).toEqual(['password', 'otp'])
      const operations = keycloakAdminFake.calls.map((call) => call.operation)
      expect(operations.lastIndexOf('DELETE /users/:id/credentials/:credentialId')).toBeLessThan(
        operations.indexOf('POST /users/:id/role-mappings/realm'),
      )
      expect(keycloakAdminFake.users.get(user.id)?.credentials).toEqual([])
      expect(keycloakAdminFake.setupEmails).toEqual([
        expect.objectContaining({ userId: user.id, actions: ['UPDATE_PASSWORD', 'CONFIGURE_TOTP', 'VERIFY_EMAIL'] }),
      ])
      // No mirror existed: it gets the e-mail only, never the typed names.
      expect(await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: user.id } })).toMatchObject({
        email: 'unverified@example.com',
        firstName: null,
        lastName: null,
      })
    })

    it('refuses an existing account that is disabled in Keycloak', async () => {
      keycloakAdminFake.addUser({ email: 'disabled@example.com', emailVerified: true, enabled: false })
      const res = await api()
        .post(jih(STAFF))
        .set(admin())
        .send({ ...invitation, email: 'disabled@example.com' })
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'STAFF_ACCOUNT_DISABLED',
        message: 'The account with this e-mail address is disabled.',
      })
      expect(keycloakAdminFake.calls.map((call) => call.operation)).toEqual(['GET /users'])
    })

    it('still sends the setup e-mail when the grant after the membership commit fails', async () => {
      let availableReads = 0
      keycloakAdminFake.beforeCall = (operation) => {
        if (operation !== 'GET /users/:id/role-mappings/realm/available') return Promise.resolve()
        availableReads += 1
        return availableReads === 2 ? Promise.reject(new Error('Keycloak hiccup')) : Promise.resolve()
      }
      const res = await api().post(jih(STAFF)).set(admin()).send(invitation)
      expect(res.status).toBe(201)
      expect(availableReads).toBe(2)
      expect(res.body.invitationSentAt).toEqual(expect.any(String))
      expect(keycloakAdminFake.setupEmails).toHaveLength(1)
    })

    it('reads the user again when it was created concurrently (Keycloak 409 on create)', async () => {
      keycloakAdminFake.raceCreate = true
      const res = await api().post(jih(STAFF)).set(admin()).send(invitation)
      expect(res.status).toBe(201)
      const user = keycloakAdminFake.findByEmail('eva.nova@example.com')
      expect(user?.firstName).toBe('Raced')
      expect(keycloakAdminFake.calls.map((call) => call.operation).slice(0, 3)).toEqual([
        'GET /users',
        'POST /users',
        'GET /users',
      ])
      expect(res.body).toMatchObject({ firstName: 'Eva', lastName: 'Nová', invitationSentAt: expect.any(String) })
    })

    it('drops a rejected service-account token and retries once with a fresh one', async () => {
      await api().post(jih(STAFF)).set(admin()).send(invitation).expect(201)
      const before = keycloakAdminFake.tokenRequests
      keycloakAdminFake.revokeTokens()
      await api()
        .post(jih(STAFF))
        .set(admin())
        .send({ ...invitation, email: 'second@example.com' })
        .expect(201)
      expect(keycloakAdminFake.tokenRequests).toBe(before + 1)
    })

    it('links the setup e-mail to the resolved centre: a target Keycloak rejects answers invitationSentAt null', async () => {
      const web = keycloakAdminFake.clients['client-uuid-web']
      if (web) web.redirectUris = []
      const res = await api().post(jih(STAFF)).set(admin()).send(invitation)
      expect(res.status).toBe(201)
      expect(res.body.invitationSentAt).toBeNull()
      const resend = await api()
        .post(jih(invitationOf(res.body.id)))
        .set(admin())
      expect(resend.status).toBe(503)
      expect(resend.body.code).toBe('IDENTITY_UNAVAILABLE')
      expect((await db.staffMember.findUniqueOrThrow({ where: { id: res.body.id } })).invitationSentAt).toBeNull()
    })

    it('reactivates a deactivated member with the new role and permissions', async () => {
      const before = await memberOf('test-reception')
      await db.staffMember.update({ where: { id: before.id }, data: { deactivatedAt: new Date() } })
      const res = await api()
        .post(STAFF)
        .set('Host', JIH_HOST)
        .set(admin())
        .send({ ...invitation, email: TEST_IDENTITIES['test-reception'].email, role: 'centre_admin', canRefund: false })
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        ...SEEDED.reception,
        id: before.id,
        firstName: 'Eva',
        lastName: 'Nová',
        role: 'centre_admin',
        canRefund: true,
        canExport: true,
        invitationSentAt: expect.any(String),
      })
      // Password, OTP and a verified e-mail already: the invitation still goes out (no actions), so the answer does
      // not tell the admin that the account is fully set up.
      expect(keycloakAdminFake.setupEmails.map((mail) => mail.actions)).toEqual([[]])
      const row = await memberOf('test-reception')
      expect(row).toMatchObject({ role: 'centre_admin', canRefund: false, canExport: false, deactivatedAt: null })
      expect(row.updatedBy).toBe((await accountOf('test-centre-admin')).id)
    })

    it('answers 409 STAFF_EXISTS for an active member, before any Keycloak call', async () => {
      const res = await api()
        .post(jih(STAFF))
        .set(admin())
        .send({ ...invitation, email: 'Test-Reception@Example.com' })
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'STAFF_EXISTS',
        message: 'This person is already active staff at this centre.',
      })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('answers 503 IDENTITY_UNAVAILABLE when Keycloak is down, and creates nothing', async () => {
      keycloakAdminFake.down = true
      const res = await api().post(STAFF).set('Host', JIH_HOST).set(admin()).send(invitation)
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      expect(await db.userAccount.count({ where: { email: 'eva.nova@example.com' } })).toBe(0)
      expect(await db.staffMember.count({ where: { centreId: CENTRE_IDS.jih } })).toBe(4)
    })

    it('answers 201 with invitationSentAt null when only the setup e-mail fails', async () => {
      keycloakAdminFake.failSetupEmail = true
      const res = await api().post(STAFF).set('Host', JIH_HOST).set(admin()).send(invitation)
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ email: 'eva.nova@example.com', invitationSentAt: null, twoFactorActive: false })
      expect((await db.staffMember.findUniqueOrThrow({ where: { id: res.body.id } })).invitationSentAt).toBeNull()
    })

    it('rejects an e-mail that would inject recipients into a mailto: link', async () => {
      const res = await api()
        .post(jih(STAFF))
        .set(admin())
        .send({ ...invitation, email: 'x?bcc=someone&subject=Hi@evil.cz' })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'email may use only letters, digits, dots, hyphens, underscores and plus signs before the @.',
      ])
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('rejects an empty body', async () => {
      const res = await api().post(jih(STAFF)).set(admin()).send({})
      expect(res.status).toBe(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: [
          'firstName must be longer than or equal to 1 characters',
          'firstName must be a string',
          'lastName must be longer than or equal to 1 characters',
          'lastName must be a string',
          'email must be shorter than or equal to 254 characters',
          'email must be an email',
          'role must be one of the following values: reception, centre_admin',
          'canRefund must be a boolean value',
          'canExport must be a boolean value',
        ],
      })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('rejects mass assignment and a realm role as staff role (whitelist)', async () => {
      const res = await api()
        .post(jih(STAFF))
        .set(admin())
        .send({ ...invitation, role: 'platform_admin', centreId: CENTRE_IDS.sever, userAccountId: UNKNOWN_ID })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property centreId should not exist',
        'property userAccountId should not exist',
        'role must be one of the following values: reception, centre_admin',
      ])
      expect(keycloakAdminFake.calls).toEqual([])
    })
  })

  describe('[PATCH] /staff/{staffMemberId}', () => {
    /** The test-centre-admin demoting and deactivating themselves: both answer the same 409. */
    const expectSelfDemotionRefused = async (id: string, code: string, message: string) => {
      for (const body of [{ role: 'reception' }, { deactivated: true }]) {
        const res = await api()
          .patch(jih(member(id)))
          .set(admin())
          .send(body)
        expect({ body, status: res.status, error: res.body }).toEqual({
          body,
          status: 409,
          error: { statusCode: 409, code, message },
        })
      }
    }

    it('is a centre_admin route', async () => {
      const { id } = await memberOf('test-reception')
      await expectStaffProtected(app, 'patch', jih(member(id)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('grants refunds and records the acting admin', async () => {
      const { id } = await memberOf('test-reception')
      const res = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ canRefund: true })
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ ...SEEDED.reception, id, canRefund: true })
      const row = await memberOf('test-reception')
      expect(row).toMatchObject({
        canRefund: true,
        canExport: false,
        updatedBy: (await accountOf('test-centre-admin')).id,
      })
    })

    it('changes the role, deactivates (access ends on the next request) and reactivates', async () => {
      const { id } = await memberOf('test-reception')
      const promoted = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ role: 'centre_admin' })
      expect(promoted.body).toMatchObject({ role: 'centre_admin', canRefund: true, canExport: true })

      const deactivated = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ deactivated: true })
      expect(deactivated.status).toBe(200)
      expect(deactivated.body.deactivatedAt).toEqual(expect.any(String))
      await api().get(jih(STAFF)).set(getAuthHeader('test-reception')).expect(404)

      const again = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ deactivated: true })
      expect(again.body.deactivatedAt).toBe(deactivated.body.deactivatedAt)

      const reactivated = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ deactivated: false })
      expect(reactivated.body.deactivatedAt).toBeNull()
      await api().get(jih(STAFF)).set(getAuthHeader('test-reception')).expect(200)
    })

    describe('a reactivation grants the realm role staff again after the commit (ADR-0035 draft)', () => {
      const patchReception = async (body: Record<string, unknown>) =>
        api()
          .patch(jih(member((await memberOf('test-reception')).id)))
          .set(admin())
          .send(body)

      beforeEach(async () => {
        expect((await patchReception({ deactivated: true })).status).toBe(200)
        // The nightly reconciler revoked the role of the deactivated member.
        const user = keycloakAdminFake.users.get(TEST_IDENTITIES['test-reception'].subject)
        if (user) user.realmRoles = []
        keycloakAdminFake.calls = []
      })

      it('grants it with no transaction open, and only on the transition', async () => {
        const reactivated = await patchReception({ deactivated: false })
        expect(reactivated.status).toBe(200)
        expect(reactivated.body.deactivatedAt).toBeNull()
        expect(keycloakAdminFake.users.get(TEST_IDENTITIES['test-reception'].subject)?.realmRoles).toEqual(['staff'])
        expect(keycloakAdminFake.calls.map((call) => call.operation)).toEqual([
          'GET /users/:id/role-mappings/realm/available',
          'POST /users/:id/role-mappings/realm',
        ])
        expectNoTransactionDuringKeycloakCalls()

        // Other changes, and a member already active, make no Keycloak call.
        keycloakAdminFake.calls = []
        expect((await patchReception({ deactivated: false, canRefund: true })).status).toBe(200)
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('grants nothing to a pending invitee whose invitation expired', async () => {
        const invited = await memberOf('test-invited-reception')
        expect(
          (
            await api()
              .patch(jih(member(invited.id)))
              .set(admin())
              .send({ deactivated: true })
          ).status,
        ).toBe(200)
        await db.staffMember.update({
          where: { id: invited.id },
          data: { invitationSentAt: new Date(Date.now() - 73 * 3_600_000) },
        })
        keycloakAdminFake.calls = []
        const reactivated = await api()
          .patch(jih(member(invited.id)))
          .set(admin())
          .send({ deactivated: false })
        expect(reactivated.status).toBe(200)
        expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain(
          'POST /users/:id/role-mappings/realm',
        )
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('answers the reactivation even when the grant fails (the reconciler grants it later)', async () => {
        keycloakAdminFake.down = true
        const reactivated = await patchReception({ deactivated: false })
        expect(reactivated.status).toBe(200)
        expect(reactivated.body.deactivatedAt).toBeNull()
        expect((await memberOf('test-reception')).deactivatedAt).toBeNull()
      })
    })

    it('answers 409 LAST_CENTRE_ADMIN when the only active admin would demote or deactivate themselves', async () => {
      const { id } = await memberOf('test-centre-admin')
      await expectSelfDemotionRefused(id, 'LAST_CENTRE_ADMIN', 'The centre must keep at least one active centre admin.')
    })

    it('answers 409 OWN_ACCESS_CHANGE when an admin changes their own role or deactivates themselves', async () => {
      const second = await memberOf('test-reception-refund')
      await db.staffMember.update({ where: { id: second.id }, data: { role: 'centre_admin' } })
      const { id } = await memberOf('test-centre-admin')
      await expectSelfDemotionRefused(
        id,
        'OWN_ACCESS_CHANGE',
        'You cannot change your own role or deactivate yourself.',
      )
      // The same role and the permission switches are not an access change.
      await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ role: 'centre_admin', canExport: false })
        .expect(200)
      // Another admin can demote them.
      const demoted = await api()
        .patch(jih(member(id)))
        .set(getAuthHeader('test-reception-refund'))
        .send({ role: 'reception' })
      expect(demoted.body).toMatchObject({ role: 'reception', canRefund: false, canExport: false })
    })

    it('answers 404 for an unknown member and 400 for a malformed id', async () => {
      const unknown = await api()
        .patch(jih(member(UNKNOWN_ID)))
        .set(admin())
        .send({ canRefund: true })
      expect(unknown.status).toBe(404)
      expect(unknown.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' })
      const malformed = await api()
        .patch(jih(member('not-a-uuid')))
        .set(admin())
        .send({ canRefund: true })
      expect(malformed.status).toBe(400)
      expect(malformed.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed (uuid is expected)',
      })
    })

    it("answers 404 for another centre's member, as for an unknown one (XC-3)", async () => {
      const account = await accountOf('test-sever-admin')
      const { id } = await db.staffMember.findUniqueOrThrow({
        where: { centreId_userAccountId: { centreId: CENTRE_IDS.sever, userAccountId: account.id } },
      })
      await expectForeignCentre404(app, 'patch', jih(member(id)), { canRefund: true })
      await expectForeignCentre404(app, 'post', jih(invitationOf(id)))
    })

    it('rejects unknown properties and a realm role', async () => {
      const { id } = await memberOf('test-reception')
      const res = await api()
        .patch(jih(member(id)))
        .set(admin())
        .send({ role: 'platform_admin', userAccountId: UNKNOWN_ID, deactivatedAt: null })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property userAccountId should not exist',
        'property deactivatedAt should not exist',
        'role must be one of the following values: reception, centre_admin',
      ])
    })
  })

  describe('[POST] /staff/{staffMemberId}/invitation', () => {
    it('is a centre_admin route', async () => {
      const { id } = await memberOf('test-invited-reception')
      await expectStaffProtected(app, 'post', jih(invitationOf(id)), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('sends the setup e-mail again to a member who never signed in with 2FA (no transaction open)', async () => {
      const { id } = await memberOf('test-invited-reception')
      // A reconciler may have revoked `staff` since the invitation (ADR-0035 draft): the resend grants it again.
      const user = keycloakAdminFake.users.get(TEST_IDENTITIES['test-invited-reception'].subject)
      if (user) user.realmRoles = []
      const res = await api().post(invitationOf(id)).set('Host', JIH_HOST).set(admin())
      expect(res.status).toBe(204)
      expect(user?.realmRoles).toEqual(['staff'])
      // No password and no OTP yet (realm export): both are set up.
      expect(keycloakAdminFake.setupEmails).toEqual([
        {
          userId: TEST_IDENTITIES['test-invited-reception'].subject,
          actions: ['UPDATE_PASSWORD', 'CONFIGURE_TOTP'],
          clientId: 'test-web',
          redirectUri: JIH_ORIGIN,
          lifespan: INVITATION_LIFESPAN_SECONDS,
        },
      ])
      expectNoTransactionDuringKeycloakCalls()
      const row = await memberOf('test-invited-reception')
      expect(row.invitationSentAt?.getTime()).toBeGreaterThan(PENDING_INVITED_AT.getTime())
      expect(row.updatedBy).toBe((await accountOf('test-centre-admin')).id)
    })

    it('answers 429 RATE_LIMITED for a second resend within a minute', async () => {
      const { id } = await memberOf('test-invited-reception')
      await api()
        .post(jih(invitationOf(id)))
        .set(admin())
        .expect(204)
      const res = await api()
        .post(jih(invitationOf(id)))
        .set(admin())
      expect(res.status).toBe(429)
      expect(res.body).toEqual({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'An invitation was sent to this staff member less than a minute ago.',
      })
      expect(keycloakAdminFake.setupEmails).toHaveLength(1)
    })

    it('answers 409 STAFF_ACCOUNT_DISABLED when the Keycloak account was disabled meanwhile', async () => {
      const { id } = await memberOf('test-invited-reception')
      const user = keycloakAdminFake.users.get(TEST_IDENTITIES['test-invited-reception'].subject)
      if (user) user.enabled = false
      const res = await api()
        .post(jih(invitationOf(id)))
        .set(admin())
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('STAFF_ACCOUNT_DISABLED')
      expect((await memberOf('test-invited-reception')).invitationSentAt).toEqual(PENDING_INVITED_AT)
    })

    it('answers 409 STAFF_ALREADY_ACTIVE for a member who already signed in with 2FA', async () => {
      const { id } = await memberOf('test-reception')
      const res = await api()
        .post(jih(invitationOf(id)))
        .set(admin())
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'STAFF_ALREADY_ACTIVE',
        message: 'This staff member has already signed in with two factors.',
      })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('answers 404 for an unknown or a deactivated member', async () => {
      await api()
        .post(jih(invitationOf(UNKNOWN_ID)))
        .set(admin())
        .expect(404)
      const { id } = await memberOf('test-invited-reception')
      await db.staffMember.update({ where: { id }, data: { deactivatedAt: new Date() } })
      const res = await api()
        .post(jih(invitationOf(id)))
        .set(admin())
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('answers 503 IDENTITY_UNAVAILABLE when Keycloak is down, leaving invitationSentAt as it was', async () => {
      keycloakAdminFake.down = true
      const { id } = await memberOf('test-invited-reception')
      const res = await api()
        .post(jih(invitationOf(id)))
        .set(admin())
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      expect((await memberOf('test-invited-reception')).invitationSentAt).toEqual(PENDING_INVITED_AT)
    })
  })
})
