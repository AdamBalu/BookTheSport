import { Controller, Get, INestApplication, Module } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { KeycloakAdminModule } from '../../src/apis/keycloak-admin/keycloak-admin.module'
import { KeycloakAdminService } from '../../src/apis/keycloak-admin/keycloak-admin.service'
import { Access } from '../../src/auth/authorization/access.decorator'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { INVITATION_PATH, STAFF_TAG } from '../../src/staff/config'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'

const STAFF = `/${STAFF_TAG}`
const JIH_HOST = `jih.${TEST_BASE_DOMAIN}`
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

/** The four seeded jih members as GET /staff answers them (ordered by last name). */
const seededMember = (username: TestUsername, lastName: string, extra: Record<string, unknown>) => ({
  id: expect.any(String),
  firstName: 'Test',
  lastName,
  email: TEST_IDENTITIES[username].email,
  role: 'reception',
  canRefund: false,
  canExport: false,
  twoFactorActive: true,
  lastSignInAt: SIGNED_IN_AT,
  invitationSentAt: INVITED_AT,
  deactivatedAt: null,
  ...extra,
})

const SEEDED = [
  seededMember('test-centre-admin', 'CentreAdmin', { role: 'centre_admin', canRefund: true, canExport: true }),
  seededMember('test-invited-reception', 'InvitedReception', { twoFactorActive: false, lastSignInAt: null }),
  seededMember('test-reception', 'Reception', {}),
  seededMember('test-reception-refund', 'ReceptionRefund', { canRefund: true, canExport: true }),
]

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
      expect(keycloakAdminFake.calls).toEqual([{ operation: 'getUser', txActive: true }])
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
      expect(res.body).toEqual({ data: SEEDED, pageSize: 50, pageNumber: 0, pageCount: 1, total: 4 })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('pages', async () => {
      const res = await api()
        .get(jih(`${STAFF}?pageSize=3&pageNumber=1`))
        .set(admin())
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ data: [SEEDED[3]], pageSize: 3, pageNumber: 1, pageCount: 2, total: 4 })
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
        'findUserByEmail',
        'createUser',
        'grantStaffRole',
        'grantStaffRole',
        'sendSetupEmail',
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
      // Names mirror the Keycloak user, not the form.
      expect(res.body).toMatchObject({
        firstName: 'Test',
        lastName: 'test-customer',
        email: 'test-customer@example.com',
      })

      expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain('createUser')
      expect(keycloakAdminFake.users.get(TEST_IDENTITIES['test-customer'].subject)?.realmRoles).toEqual(['staff'])
      // Verified, with a password: only the OTP set-up.
      expect(keycloakAdminFake.setupEmails.map((mail) => mail.actions)).toEqual([['CONFIGURE_TOTP']])
      expectNoTransactionDuringKeycloakCalls()

      expect(await db.userAccount.count({ where: { email: 'test-customer@example.com' } })).toBe(1)
      expect(await memberOf('test-customer')).toMatchObject({ id: res.body.id, userAccountId: customer.id })
      const profiles = await db.customerProfile.findMany({
        where: { userAccountId: customer.id },
        select: { centreId: true },
        orderBy: { centreId: 'asc' },
      })
      expect(profiles).toEqual([{ centreId: CENTRE_IDS.jih }, { centreId: CENTRE_IDS.sever }])
    })

    it('forces a new password on an existing account whose e-mail was never verified (T1)', async () => {
      const user = keycloakAdminFake.addUser({ email: 'unverified@example.com', firstName: 'Un', lastName: 'Verified' })
      const res = await api()
        .post(STAFF)
        .set('Host', JIH_HOST)
        .set(admin())
        .send({ ...invitation, email: 'unverified@example.com' })
      expect(res.status).toBe(201)
      expect(keycloakAdminFake.calls.map((call) => call.operation)).not.toContain('createUser')
      expect(keycloakAdminFake.setupEmails).toEqual([
        expect.objectContaining({ userId: user.id, actions: ['UPDATE_PASSWORD', 'CONFIGURE_TOTP', 'VERIFY_EMAIL'] }),
      ])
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
      // Password, OTP and a verified e-mail already: nothing to set up, so no e-mail.
      expect(res.body).toEqual({
        ...SEEDED[2],
        id: before.id,
        // The mirror takes the Keycloak user's name.
        lastName: 'test-reception',
        role: 'centre_admin',
        canRefund: true,
        canExport: true,
        invitationSentAt: null,
      })
      expect(keycloakAdminFake.setupEmails).toEqual([])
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
      expect(res.body).toEqual({ ...SEEDED[2], id, canRefund: true })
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
      const res = await api().post(invitationOf(id)).set('Host', JIH_HOST).set(admin())
      expect(res.status).toBe(204)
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
      expect(row.invitationSentAt?.getTime()).toBeGreaterThan(new Date(INVITED_AT).getTime())
      expect(row.updatedBy).toBe((await accountOf('test-centre-admin')).id)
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
      expect((await memberOf('test-invited-reception')).invitationSentAt?.toISOString()).toBe(INVITED_AT)
    })
  })
})
