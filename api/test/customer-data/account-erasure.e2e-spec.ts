import { HttpStatus, INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { KeycloakUserEraser } from '../../src/apis/keycloak-admin/keycloak-user.eraser'
import { ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import {
  ANONYMISE_PATH,
  ERASURE_PREVIEW_PATH,
  ME_ACCOUNT_PATH,
  ME_ERASURE_PREVIEW_PATH,
} from '../../src/customer-data/config'
import { AccountErasureService } from '../../src/customer-data/erasure/account-erasure.service'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { AccountErasureFinishTask } from '../../src/platform/cron/account-erasure-finish.task'
import { PlatformCronModule } from '../../src/platform/cron/platform-cron.module'
import { PlatformDb } from '../../src/platform/db/platform-db.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { postLedger } from '../../src/sales/ledger/posting'
import { STAFF_TAG } from '../../src/staff/config'
import { createTestTaskContext } from '../create-app'
import { cardBooking, createCardTestApp, plusHours } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectSignedIn } from '../utils/security.utils'
import { scanForCanaries } from './erasure-fixtures'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const HOUR_MS = 3_600_000
const ME_PROFILE = `/${ME_TAG}/${PROFILE_PATH}`
const ME_ACCOUNT = `/${ME_TAG}/${ME_ACCOUNT_PATH}`
const ME_PREVIEW = `/${ME_TAG}/${ME_ERASURE_PREVIEW_PATH}`
const ME = `/${ME_TAG}`
const DELETE_USER = 'DELETE /users/:id'
const ROLES_READ = 'GET /users/:id/role-mappings/realm/composite'
const REMOVED = { loginRemoved: true, loginOutcome: 'removed', pending: false }
const PENDING = { loginRemoved: false, loginOutcome: 'removed', pending: true }
const ERASURE_PENDING = { statusCode: 409, code: 'ACCOUNT_ERASURE_PENDING', message: 'This account is being deleted.' }
const REAUTH = { statusCode: 403, code: 'REAUTH_REQUIRED', message: 'Sign in again to delete your data.' }
const NO_PROFILE = { statusCode: 404, code: 'PROFILE_NOT_FOUND', message: 'You have no profile at this centre yet.' }
const ONBOARDING = {
  firstName: 'Mazaná',
  lastName: 'Zákaznice',
  phone: null,
  language: 'cs',
  acceptTerms: true,
  marketingConsent: false,
}

type Centre = 'jih' | 'sever'
const CENTRE_ID: Readonly<Record<Centre, string>> = { jih: JIH, sever: SEVER }

interface Person {
  subject: string
  email: string
  accountId: string
  token: (options?: { authTime?: number | null }) => Record<string, string>
}

/**
 * Customer-data design §2.4, §4.1, §5.2, §11 T4, §11.1 and the plan's Review Focus 1–3: deleting a profile or everything,
 * the login's resumable removal with Keycloak failing at each step, stale tokens after each state, and the login's return.
 */
describe('Account erasure', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = () => request(app.getHttpServer())
  const del = (centre: Centre, path: string, person: Person) =>
    api().delete(centreUrl(centre, path)).set(person.token())
  const finishTask = () =>
    new AccountErasureFinishTask(
      app.get(PlatformDb, { strict: false }),
      app.get(AccountErasureService, { strict: false }),
      app.get(CustomLogger, { strict: false }),
    )
  const expectAnswer = (res: request.Response, status: number, body: unknown) => {
    expect({ status: res.status, body: res.body as unknown }).toEqual({ status, body })
  }

  /** A fresh Keycloak user, onboarded at the centres given: every test deletes people of its own. */
  const person = async (centres: Centre[], identity: TestUsername = 'test-customer', roles: string[] = []) => {
    const subject = randomUUID()
    const email = `mazana.${subject}@example.cz`
    keycloakAdminFake.addUser({ id: subject, email, emailVerified: true, realmRoles: roles })
    const token: Person['token'] = (options = {}) => getAuthHeader(identity, { subject, email, ...options })
    for (const centre of centres) {
      const res = await api().post(centreUrl(centre, ME_PROFILE)).set(token()).send(ONBOARDING)
      expect({ status: res.status, body: res.status === 201 ? null : (res.body as unknown) }).toEqual({
        status: 201,
        body: null,
      })
    }
    const { id: accountId } = await db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: subject },
      select: { id: true },
    })
    return { subject, email, accountId, token } satisfies Person
  }
  const profileOf = (centre: Centre, accountId: string) =>
    inCentre(db, CENTRE_ID[centre], (tx) =>
      // By centre as well: the test owner is a superuser, so row level security does not bind it.
      tx.customerProfile.findFirst({
        where: { userAccountId: accountId, centreId: CENTRE_ID[centre] },
        select: { id: true },
      }),
    )
  const requireProfile = async (centre: Centre, accountId: string): Promise<string> => {
    const profile = await profileOf(centre, accountId)
    if (!profile) throw new Error('The fixture has no profile there.')
    return profile.id
  }
  const anonymisedAtOf = async (centre: Centre, profileId: string) =>
    (
      await inCentre(db, CENTRE_ID[centre], (tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: profileId }, select: { anonymisedAt: true } }),
      )
    ).anonymisedAt
  const mirror = (subject: string) =>
    db.userAccount.findUnique({
      where: { keycloakSubject: subject },
      select: { id: true, email: true, firstName: true, lastName: true, erasureRequestedAt: true, erasedAt: true },
    })
  const entriesOf = (centre: Centre, profileId: string) =>
    inCentre(db, CENTRE_ID[centre], (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'CustomerErasure', entityId: profileId },
        select: { actorKind: true, actorAccountId: true, newValues: true },
      }),
    )
  const upcoming = (profileId: string) =>
    inCentre(db, JIH, (tx) =>
      cardBooking(tx, {
        profileId,
        startsAt: plusHours(new Date(), 72 + Math.random() * 1000),
        status: 'confirmed_unpaid',
      }),
    )
  const debt = (profileId: string) =>
    inCentre(db, JIH, (tx) =>
      cardBooking(tx, {
        profileId,
        startsAt: plusHours(new Date(), -24 * 30 - Math.random() * 1000),
        status: 'cancelled',
        fee: { kind: 'cancellation_fee', amountMinor: 15_000, dueMinor: 15_000, at: plusHours(new Date(), -24 * 29) },
      }),
    )
  const membership = (who: Person, centreId: string, deactivatedAt: Date | null) =>
    inCentre(db, centreId, (tx) =>
      tx.staffMember.create({
        data: {
          centreId,
          userAccountId: who.accountId,
          role: 'reception',
          activatedAt: new Date(),
          deactivatedAt,
          updatedBy: who.accountId,
        },
        select: { id: true },
      }),
    )
  const request_ = (accountId: string) => db.$executeRaw`SELECT app_account_erasure(${accountId}::uuid, 'request')`
  const ageErasure = (accountId: string, hours: number) =>
    db.userAccount.update({
      where: { id: accountId },
      data: { erasedAt: new Date(Date.now() - hours * HOUR_MS) },
    })
  const operations = () => keycloakAdminFake.calls.map((call) => call.operation)

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterAll(async () => {
    keycloakAdminFake.reset()
    await app.close()
  })

  describe('Security (§11.1)', () => {
    it.each([ME_PROFILE, ME_ACCOUNT])('[DELETE] %s: 401 with no token or a bad one', async (path) => {
      await expectSignedIn(app, 'delete', centreUrl('jih', path))
      await api()
        .delete(centreUrl('jih', path))
        .set(getAuthHeader('test-customer', { expired: true }))
        .expect(401)
    })

    it('[GET] the preview: 401 with no token or a bad one', async () => {
      await expectSignedIn(app, 'get', centreUrl('jih', ME_PREVIEW))
    })

    it.each([ME_PROFILE, ME_ACCOUNT])('[DELETE] %s: a staff token with no profile answers 404', async (path) => {
      const res = await api().delete(centreUrl('jih', path)).set(getAuthHeader('test-reception'))
      expectAnswer(res, 404, NO_PROFILE)
    })

    it('[GET] the preview: a staff token with no profile answers 404', async () => {
      const res = await api().get(centreUrl('jih', ME_PREVIEW)).set(getAuthHeader('test-reception'))
      expectAnswer(res, 404, NO_PROFILE)
    })

    it.each([ME_PROFILE, ME_ACCOUNT])(
      '[DELETE] %s: refused with no auth_time, and with one older than 15 minutes, nothing changed',
      async (path) => {
        const who = await person(['jih'])
        const profileId = await requireProfile('jih', who.accountId)
        const password = await api()
          .delete(centreUrl('jih', path))
          .set(who.token({ authTime: null }))
        expectAnswer(password, 403, REAUTH)
        const stale = await api()
          .delete(centreUrl('jih', path))
          .set(who.token({ authTime: Math.floor(Date.now() / 1_000) - 16 * 60 }))
        expectAnswer(stale, 403, REAUTH)
        expect(await anonymisedAtOf('jih', profileId)).toBeNull()
        expect((await mirror(who.subject))?.erasureRequestedAt).toBeNull()
        expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      },
    )

    it.each([ME_PROFILE, ME_ACCOUNT])('[DELETE] %s: a body is refused, nothing changed', async (path) => {
      const who = await person(['jih'])
      const profileId = await requireProfile('jih', who.accountId)
      const res = await api().delete(centreUrl('jih', path)).set(who.token()).send({ profileId })
      expectAnswer(res, 400, { statusCode: 400, code: 'VALIDATION_FAILED', message: 'This route takes no body.' })
      expect(await anonymisedAtOf('jih', profileId)).toBeNull()
    })

    it('logs ids and counts only: no name or e-mail, on the way to a failure either', async () => {
      const who = await person(['jih'])
      const logger = app.get(CustomLogger)
      const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))
      await api().get(centreUrl('jih', ME_PREVIEW)).set(who.token()).expect(200)
      keycloakAdminFake.failUserDelete = true
      await del('jih', ME_PROFILE, who).expect(200)
      const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls))
      spies.forEach((spy) => {
        spy.mockRestore()
      })
      expect(logged).toContain('ACCOUNT_ERASURE_LEFT_PENDING')
      for (const personal of [who.email, ONBOARDING.firstName, ONBOARDING.lastName])
        expect({ personal, logged: logged.includes(personal) }).toEqual({ personal, logged: false })
    })

    it('answers carry no-store', async () => {
      const who = await person(['jih'])
      const preview = await api().get(centreUrl('jih', ME_PREVIEW)).set(who.token()).expect(200)
      expect(preview.headers['cache-control']).toBe('no-store')
      const deleted = await del('jih', ME_PROFILE, who).expect(200)
      expect(deleted.headers['cache-control']).toBe('no-store')
    })
  })

  describe('[GET] the preview', () => {
    it('lists this centre first, then the others by name, with the caller’s own counts only', async () => {
      const who = await person(['jih', 'sever'])
      await upcoming(await requireProfile('jih', who.accountId))
      const res = await api().get(centreUrl('sever', ME_PREVIEW)).set(who.token())
      expectAnswer(res, 200, {
        reauthRequired: false,
        centres: [
          {
            centreName: expect.any(String) as string,
            current: true,
            upcomingBookings: 0,
            debtMinor: 0,
            creditMinor: 0,
            passMinor: 0,
            currency: 'EUR',
            payoutAllowed: false,
            blockers: [],
          },
          {
            centreName: expect.any(String) as string,
            current: false,
            upcomingBookings: 1,
            debtMinor: 0,
            creditMinor: 0,
            passMinor: 0,
            currency: 'CZK',
            payoutAllowed: false,
            blockers: ['upcoming_booking'],
          },
        ],
        loginAfterThisCentre: 'kept_other_profiles',
        loginAfterEverywhere: 'removed',
      })
    })

    it('says a re-sign-in is needed, and works with Keycloak down: the role is read from the token', async () => {
      keycloakAdminFake.down = true
      const who = await person(['jih'], 'test-platform-admin')
      const res = await api()
        .get(centreUrl('jih', ME_PREVIEW))
        .set(who.token({ authTime: null }))
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        reauthRequired: true,
        loginAfterThisCentre: 'kept_platform_admin',
        loginAfterEverywhere: 'kept_platform_admin',
      })
    })

    it('says the login stays for an active membership', async () => {
      const who = await person(['jih'])
      await membership(who, SEVER, null)
      const res = await api().get(centreUrl('jih', ME_PREVIEW)).set(who.token()).expect(200)
      expect(res.body).toMatchObject({ loginAfterThisCentre: 'kept_staff', loginAfterEverywhere: 'kept_staff' })
    })

    it('shows the debt with its amount', async () => {
      const who = await person(['jih'])
      await debt(await requireProfile('jih', who.accountId))
      const res = await api().get(centreUrl('jih', ME_PREVIEW)).set(who.token()).expect(200)
      expect(res.body).toMatchObject({ centres: [{ debtMinor: 15_000, blockers: ['debt'] }] })
    })
  })

  describe('[DELETE] /me/profile', () => {
    it('one centre with another left: the login stays, Keycloak is never called, the other centre is unchanged', async () => {
      const who = await person(['jih', 'sever'])
      const jih = await requireProfile('jih', who.accountId)
      const sever = await requireProfile('sever', who.accountId)
      const res = await del('jih', ME_PROFILE, who)
      expectAnswer(res, 200, { loginRemoved: false, loginOutcome: 'kept_other_profiles', pending: false })
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(await anonymisedAtOf('sever', sever)).toBeNull()
      expect(await mirror(who.subject)).toMatchObject({ email: who.email, erasureRequestedAt: null, erasedAt: null })
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect(operations().filter((op) => op !== 'POST /token')).toEqual([])
      expect(await entriesOf('jih', jih)).toEqual([
        {
          actorKind: 'customer',
          actorAccountId: null,
          newValues: expect.objectContaining({ trigger: 'customer', survivorId: jih }) as unknown,
        },
      ])
    })

    it('Review Focus 2: the same token then finds no profile here, and onboarding here creates a new one', async () => {
      const who = await person(['jih', 'sever'])
      const old = await requireProfile('jih', who.accountId)
      const sever = await api().get(centreUrl('sever', ME)).set(who.token()).expect(200)
      await del('jih', ME_PROFILE, who).expect(200)

      const me = await api().get(centreUrl('jih', ME)).set(who.token()).expect(200)
      expect(me.body).toMatchObject({ profile: null })
      const after = await api().get(centreUrl('sever', ME)).set(who.token()).expect(200)
      expect(after.body).toEqual(sever.body)

      await api().post(centreUrl('jih', ME_PROFILE)).set(who.token()).send(ONBOARDING).expect(201)
      const fresh = await requireProfile('jih', who.accountId)
      expect(fresh).not.toBe(old)
      expect(await anonymisedAtOf('jih', old)).not.toBeNull()
      expect(await anonymisedAtOf('jih', fresh)).toBeNull()
    })

    it('Review Focus 3: a second press answers without a 500 and writes no second entry', async () => {
      const who = await person(['jih', 'sever'])
      const jih = await requireProfile('jih', who.accountId)
      await del('jih', ME_PROFILE, who).expect(200)
      expectAnswer(await del('jih', ME_PROFILE, who), 404, NO_PROFILE)
      expect(await entriesOf('jih', jih)).toHaveLength(1)
    })

    it('the last centre: the login goes through every step, and a second press answers the same', async () => {
      const who = await person(['jih'])
      const jih = await requireProfile('jih', who.accountId)
      expectAnswer(await del('jih', ME_PROFILE, who), 200, REMOVED)
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      expect(await mirror(who.subject)).toEqual({
        id: who.accountId,
        email: `deleted+${who.accountId}@invalid`,
        firstName: null,
        lastName: null,
        erasureRequestedAt: expect.any(Date) as Date,
        erasedAt: expect.any(Date) as Date,
      })
      expectAnswer(await del('jih', ME_PROFILE, who), 200, REMOVED)
      expect(await entriesOf('jih', jih)).toHaveLength(1)
    })

    it('refused for an upcoming booking and for a debt: no request is left behind', async () => {
      const blocked = await person(['jih'])
      const upcomingId = await requireProfile('jih', blocked.accountId)
      await upcoming(upcomingId)
      const refused = await del('jih', ME_PROFILE, blocked)
      expect({ status: refused.status, code: (refused.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'ERASURE_BLOCKED',
      })
      expect((refused.body as { details: string[] }).details[1]).toBe('upcoming_booking')
      expect(await mirror(blocked.subject)).toMatchObject({ email: blocked.email, erasureRequestedAt: null })
      expect(await anonymisedAtOf('jih', upcomingId)).toBeNull()

      const owing = await person(['jih'])
      await debt(await requireProfile('jih', owing.accountId))
      const debtRefused = await del('jih', ME_PROFILE, owing)
      expect((debtRefused.body as { details: string[] }).details[1]).toBe('debt')
      expect(await mirror(owing.subject)).toMatchObject({ erasureRequestedAt: null })
    })

    it('active staff: the profile goes, the login stays', async () => {
      const who = await person(['jih'])
      await membership(who, SEVER, null)
      const jih = await requireProfile('jih', who.accountId)
      expectAnswer(await del('jih', ME_PROFILE, who), 200, {
        loginRemoved: false,
        loginOutcome: 'kept_staff',
        pending: false,
      })
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect(operations()).not.toContain(DELETE_USER)
      expect((await mirror(who.subject))?.erasureRequestedAt).toBeNull()
    })

    it('a platform admin: the profile goes, the Keycloak user is never deleted', async () => {
      const who = await person(['jih'], 'test-platform-admin', ['platform_admin'])
      const jih = await requireProfile('jih', who.accountId)
      expectAnswer(await del('jih', ME_PROFILE, who), 200, {
        loginRemoved: false,
        loginOutcome: 'kept_platform_admin',
        pending: false,
      })
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect(operations()).not.toContain(DELETE_USER)
      expect(await mirror(who.subject)).toMatchObject({ email: who.email, erasureRequestedAt: null })
    })

    it('only deactivated memberships: the login goes, and the mirror stays as a nameless anchor', async () => {
      const who = await person(['jih'])
      const { id: memberId } = await membership(who, JIH, new Date())
      expectAnswer(await del('jih', ME_PROFILE, who), 200, REMOVED)
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)

      const admin = getAuthHeader('test-centre-admin')
      const list = await api()
        .get(centreUrl('jih', `/${STAFF_TAG}`))
        .set(admin)
        .expect(200)
      const members = (list.body as { data: { id: string; accountErased: boolean; email: string | null }[] }).data
      const row = members.find((member) => member.id === memberId)
      expect(row).toMatchObject({ accountErased: true, email: null, firstName: null, lastName: null })
      const other = members.find((member) => member.id !== memberId)
      expect(other?.accountErased).toBe(false)
      expect(other?.email).toEqual(expect.any(String))

      // Orchestrator decision 6: the api refuses to bring an erased member back.
      const reactivate = await api()
        .patch(centreUrl('jih', `/${STAFF_TAG}/${memberId}`))
        .set(admin)
        .send({ deactivated: false })
      expectAnswer(reactivate, 409, ERASURE_PENDING)

      await ageErasure(who.accountId, 25)
      await finishTask().run()
      const anchor = await db.userAccount.findUniqueOrThrow({ where: { id: who.accountId } })
      expect(anchor).toMatchObject({
        keycloakSubject: `deleted:${who.accountId}`,
        email: `deleted+${who.accountId}@invalid`,
        firstName: null,
        lastName: null,
      })
      // The anchor stays finished: the next run neither fails on it nor calls Keycloak for it.
      keycloakAdminFake.calls = []
      await finishTask().run()
      expect(operations()).toEqual([])
    })
  })

  describe('[DELETE] /me/account', () => {
    it('a blocker at another centre: nothing changes anywhere', async () => {
      const who = await person(['jih', 'sever'])
      const jih = await requireProfile('jih', who.accountId)
      const sever = await requireProfile('sever', who.accountId)
      await upcoming(jih)
      const res = await del('sever', ME_ACCOUNT, who)
      expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
        status: 409,
        code: 'ERASURE_BLOCKED',
      })
      expect((res.body as { details: string[] }).details).toEqual([expect.any(String), 'upcoming_booking'])
      expect(await anonymisedAtOf('jih', jih)).toBeNull()
      expect(await anonymisedAtOf('sever', sever)).toBeNull()
      expect(await mirror(who.subject)).toMatchObject({ email: who.email, erasureRequestedAt: null })
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
    })

    describe('a balance that arrives after the check (credit design §8.3)', () => {
      const landingOn = (centreOf: Record<string, Centre>) => {
        const erasure = app.get(ProfileErasureService, { strict: false })
        const real = erasure.erase.bind(erasure)
        return jest.spyOn(erasure, 'erase').mockImplementation(async (tx, profileId, mode, now) => {
          if (centreOf[profileId])
            await postLedger(tx, {
              kind: 'opening_balance',
              actor: { kind: 'import', staffId: null },
              occurredAt: now,
              entries: [
                { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 40_000 },
                { account: { kind: 'customer_credit', profileId }, amountMinor: -40_000 },
              ],
            })
          return real(tx, profileId, mode, now)
        })
      }

      afterEach(() => {
        jest.restoreAllMocks()
      })

      it('at this centre: 409 as the first check answers, nobody erased here, no request, and the login stays', async () => {
        const who = await person(['jih', 'sever'])
        const jih = await requireProfile('jih', who.accountId)
        landingOn({ [jih]: 'jih' })

        const res = await del('jih', ME_ACCOUNT, who)

        expect({ status: res.status, code: (res.body as { code: string }).code }).toEqual({
          status: 409,
          code: 'ERASURE_BLOCKED',
        })
        expect((res.body as { details: string[] }).details).toEqual([expect.any(String), 'credit'])
        expect(await anonymisedAtOf('jih', jih)).toBeNull()
        expect(await mirror(who.subject)).toMatchObject({ erasureRequestedAt: null })
        expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      })

      it('at another centre: refused there and here, with the request not made', async () => {
        const who = await person(['jih', 'sever'])
        const jih = await requireProfile('jih', who.accountId)
        const sever = await requireProfile('sever', who.accountId)
        landingOn({ [sever]: 'sever' })

        const res = await del('jih', ME_ACCOUNT, who)

        expect(res.status).toBe(409)
        expect(await anonymisedAtOf('sever', sever)).toBeNull()
        expect(await anonymisedAtOf('jih', jih)).toBeNull()
        expect(await mirror(who.subject)).toMatchObject({ erasureRequestedAt: null })
      })
    })

    it('every profile, then the login', async () => {
      const who = await person(['jih', 'sever'])
      const jih = await requireProfile('jih', who.accountId)
      const sever = await requireProfile('sever', who.accountId)
      expectAnswer(await del('jih', ME_ACCOUNT, who), 200, REMOVED)
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(await anonymisedAtOf('sever', sever)).not.toBeNull()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      for (const [centre, id] of [
        ['jih', jih],
        ['sever', sever],
      ] as const) {
        expect(await entriesOf(centre, id)).toEqual([
          {
            actorKind: 'customer',
            actorAccountId: null,
            newValues: expect.objectContaining({ trigger: 'everywhere' }) as unknown,
          },
        ])
      }
    })

    it('active staff and a platform admin: every profile goes, the login stays', async () => {
      const staff = await person(['jih', 'sever'])
      await membership(staff, SEVER, null)
      const staffAnswer = await del('jih', ME_ACCOUNT, staff)
      expectAnswer(staffAnswer, 200, { loginRemoved: false, loginOutcome: 'kept_staff', pending: false })
      expect(await profileOf('jih', staff.accountId)).toBeNull()
      expect(await profileOf('sever', staff.accountId)).toBeNull()
      expect(keycloakAdminFake.users.has(staff.subject)).toBe(true)

      const platform = await person(['jih'], 'test-platform-admin', ['platform_admin'])
      const platformAnswer = await del('jih', ME_ACCOUNT, platform)
      expectAnswer(platformAnswer, 200, { loginRemoved: false, loginOutcome: 'kept_platform_admin', pending: false })
      expect(keycloakAdminFake.users.has(platform.subject)).toBe(true)
      expect(operations()).not.toContain(DELETE_USER)
    })
  })

  describe('Keycloak failing at each step, and the hourly task', () => {
    it('down before the request: 503 on both routes, nothing changed', async () => {
      const who = await person(['jih'])
      const jih = await requireProfile('jih', who.accountId)
      keycloakAdminFake.down = true
      for (const path of [ME_PROFILE, ME_ACCOUNT]) {
        const res = await del('jih', path, who)
        expectAnswer(res, 503, { statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      }
      expect(await anonymisedAtOf('jih', jih)).toBeNull()
      expect(await mirror(who.subject)).toMatchObject({ email: who.email, erasureRequestedAt: null })
    })

    it('down with another centre left: the per-centre delete does not need it', async () => {
      const who = await person(['jih', 'sever'])
      keycloakAdminFake.down = true
      expectAnswer(await del('jih', ME_PROFILE, who), 200, {
        loginRemoved: false,
        loginOutcome: 'kept_other_profiles',
        pending: false,
      })
    })

    it('the delete failing: pending, stripped, and the task finishes it', async () => {
      const who = await person(['jih'])
      const jih = await requireProfile('jih', who.accountId)
      keycloakAdminFake.failUserDelete = true
      expectAnswer(await del('jih', ME_PROFILE, who), 200, PENDING)
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(await mirror(who.subject)).toMatchObject({
        email: `deleted+${who.accountId}@invalid`,
        firstName: null,
        erasedAt: null,
        erasureRequestedAt: expect.any(Date) as Date,
      })
      // Stale tokens are refused meanwhile, with no ghost mirror and no profile.
      expectAnswer(await api().get(centreUrl('jih', ME)).set(who.token()), 409, ERASURE_PENDING)

      // A run that still fails exits non-zero and changes nothing further.
      await expect(finishTask().run()).rejects.toThrow('could not be finished')
      expect((await mirror(who.subject))?.erasedAt).toBeNull()

      keycloakAdminFake.failUserDelete = false
      await finishTask().run()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      expect((await mirror(who.subject))?.erasedAt).toEqual(expect.any(Date))
    })

    it('Keycloak down for the whole request after the check: the same', async () => {
      const who = await person(['jih'])
      keycloakAdminFake.afterCall = (operation) => {
        if (operation === ROLES_READ) keycloakAdminFake.down = true
        return Promise.resolve()
      }
      expectAnswer(await del('jih', ME_PROFILE, who), 200, PENDING)
      keycloakAdminFake.afterCall = null
      keycloakAdminFake.down = false
      await finishTask().run()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
    })

    it('a lost answer: the user is gone though the delete failed to answer, and the task treats that as done', async () => {
      const who = await person(['jih'])
      keycloakAdminFake.loseUserDeleteAnswer = true
      expectAnswer(await del('jih', ME_PROFILE, who), 200, PENDING)
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      await finishTask().run()
      expect((await mirror(who.subject))?.erasedAt).toEqual(expect.any(Date))
    })

    it('a misrouted 404 is not "gone": the step stays pending', async () => {
      const who = await person(['jih'])
      keycloakAdminFake.beforeCall = (operation) => {
        if (operation === DELETE_USER) keycloakAdminFake.realmMissing = true
        return Promise.resolve()
      }
      expectAnswer(await del('jih', ME_PROFILE, who), 200, PENDING)
      expect((await mirror(who.subject))?.erasedAt).toBeNull()
      keycloakAdminFake.beforeCall = null
      keycloakAdminFake.realmMissing = false
      await finishTask().run()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
    })

    it('a crash right after an accepted "everywhere": the task erases what is left, blockers aside', async () => {
      const who = await person(['jih', 'sever'])
      const jih = await requireProfile('jih', who.accountId)
      const sever = await requireProfile('sever', who.accountId)
      await request_(who.accountId)
      await upcoming(jih)
      await finishTask().run()
      expect(await anonymisedAtOf('jih', jih)).not.toBeNull()
      expect(await anonymisedAtOf('sever', sever)).not.toBeNull()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      expect((await entriesOf('jih', jih))[0]?.newValues).toMatchObject({ trigger: 'everywhere' })
    })

    it('a platform admin found in erasure is never deleted, by the task either', async () => {
      const who = await person(['jih'], 'test-platform-admin', ['platform_admin'])
      await request_(who.accountId)
      await finishTask().run()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect(operations()).not.toContain(DELETE_USER)
      expect(await mirror(who.subject)).toMatchObject({ email: who.email, erasedAt: null })
    })

    it('the eraser itself refuses a platform admin, whoever calls it', async () => {
      const who = await person(['jih'], 'test-platform-admin', ['platform_admin'])
      await expect(app.get(KeycloakUserEraser, { strict: false }).delete(who.subject)).rejects.toThrow(
        'A platform admin is never deleted.',
      )
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect(operations()).not.toContain(DELETE_USER)
    })

    it('Keycloak is never called inside a transaction', async () => {
      const txHost = app.get(TransactionHost)
      keycloakAdminFake.txProbe = () => txHost.isTransactionActive()
      const who = await person(['jih', 'sever'])
      await del('jih', ME_ACCOUNT, who).expect(200)
      const calls = keycloakAdminFake.calls.filter((call) => call.operation !== 'POST /token')
      expect(calls.map((call) => call.operation)).toContain(DELETE_USER)
      expect(calls.filter((call) => call.txActive !== false)).toEqual([])
    })
  })

  describe('Stale tokens after each state', () => {
    const expectRefused = async (who: Person) => {
      const before = await db.userAccount.count({ where: { keycloakSubject: who.subject } })
      expectAnswer(await api().get(centreUrl('jih', ME)).set(who.token()), 409, ERASURE_PENDING)
      expectAnswer(await api().get(centreUrl('jih', ME_PREVIEW)).set(who.token()), 409, ERASURE_PENDING)
      const onboard = await api().post(centreUrl('jih', ME_PROFILE)).set(who.token()).send(ONBOARDING)
      expectAnswer(onboard, 409, ERASURE_PENDING)
      expect(await db.userAccount.count({ where: { keycloakSubject: who.subject } })).toBe(before)
      expect(await profileOf('jih', who.accountId)).toBeNull()
    }

    it('requested', async () => {
      const who = await person(['sever'])
      await request_(who.accountId)
      await expectRefused(who)
    })

    it('stripped', async () => {
      const who = await person(['jih'])
      keycloakAdminFake.failUserDelete = true
      await del('jih', ME_PROFILE, who).expect(200)
      await expectRefused(who)
    })

    it('erased', async () => {
      const who = await person(['jih'])
      await del('jih', ME_PROFILE, who).expect(200)
      await expectRefused(who)
    })
  })

  describe('After 24 hours', () => {
    it('`remove` waits, then the row goes, and references to it clear', async () => {
      const who = await person(['jih'])
      await del('jih', ME_PROFILE, who).expect(200)

      await finishTask().run()
      expect(await mirror(who.subject)).not.toBeNull()
      await ageErasure(who.accountId, 23)
      await finishTask().run()
      expect(await mirror(who.subject)).not.toBeNull()

      await ageErasure(who.accountId, 25)
      await finishTask().run()
      expect(await db.userAccount.findUnique({ where: { id: who.accountId } })).toBeNull()
    })

    it('Review Focus 1: the same e-mail signs up again as a stranger', async () => {
      const first = await person(['jih'])
      const old = await requireProfile('jih', first.accountId)
      const { customerNumber: oldNumber } = await inCentre(db, JIH, (tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: old }, select: { customerNumber: true } }),
      )
      await del('jih', ME_PROFILE, first).expect(200)

      // At once, before the 24 h: the strip already freed the address.
      const subject = randomUUID()
      keycloakAdminFake.addUser({ id: subject, email: first.email, emailVerified: true })
      const token = getAuthHeader('test-customer', { subject, email: first.email })
      await api().get(centreUrl('jih', ME)).set(token).expect(200)
      const created = await api().post(centreUrl('jih', ME_PROFILE)).set(token).send(ONBOARDING).expect(201)

      const account = await db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: subject } })
      expect(account.id).not.toBe(first.accountId)
      expect(account.email).toBe(first.email)
      const fresh = await requireProfile('jih', account.id)
      expect(fresh).not.toBe(old)
      const { customerNumber } = await inCentre(db, JIH, (tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: fresh }, select: { customerNumber: true } }),
      )
      expect(customerNumber).not.toBe(oldNumber)
      expect(created.status).toBe(HttpStatus.CREATED)
      // Nothing links them: the anonymised profile keeps no account, and the tombstone did not collide.
      expect(await mirror(first.subject)).toMatchObject({ email: `deleted+${first.accountId}@invalid` })
      expect(
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.findUniqueOrThrow({ where: { id: old }, select: { userAccountId: true } }),
        ),
      ).toEqual({ userAccountId: null })
    })

    it('leaves no trace of the person in any table of the centre, the account mirror included', async () => {
      const who = await person(['jih'])
      const firstName = `Kanárek${who.accountId.slice(0, 8)}`
      await api().patch(centreUrl('jih', ME_PROFILE)).set(who.token()).send({ firstName }).expect(200)
      await api().get(centreUrl('jih', ME)).set(who.token()).expect(200)
      await del('jih', ME_PROFILE, who).expect(200)
      await ageErasure(who.accountId, 25)
      await finishTask().run()
      const needles = [firstName, who.email, who.accountId]
      expect(await scanForCanaries(db, JIH, needles)).toEqual([])
    })
  })

  describe('The staff route gains the login rule', () => {
    const admin = () => getAuthHeader('test-centre-admin')
    const anonymise = (profileId: string) =>
      api().post(customerUrl(ANONYMISE_PATH, profileId)).set(admin()).send({ acceptDebt: false })

    it('the last profile: the login goes, and the answer says nothing about it (XC-3)', async () => {
      const who = await person(['jih'])
      const res = await anonymise(await requireProfile('jih', who.accountId))
      expectAnswer(res, 200, { anonymisedAt: expect.any(String) as string })
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
      expect((await mirror(who.subject))?.erasedAt).toEqual(expect.any(Date))
    })

    it('a profile left at another centre: the login stays, with the same answer', async () => {
      const who = await person(['jih', 'sever'])
      const res = await anonymise(await requireProfile('jih', who.accountId))
      expectAnswer(res, 200, { anonymisedAt: expect.any(String) as string })
      expect(keycloakAdminFake.users.has(who.subject)).toBe(true)
      expect((await mirror(who.subject))?.erasureRequestedAt).toBeNull()
    })

    it('Keycloak down: the same answer, and the task decides later', async () => {
      const who = await person(['jih'])
      keycloakAdminFake.down = true
      const res = await anonymise(await requireProfile('jih', who.accountId))
      expectAnswer(res, 200, { anonymisedAt: expect.any(String) as string })
      expect((await mirror(who.subject))?.erasureRequestedAt).toEqual(expect.any(Date))
      keycloakAdminFake.down = false
      await finishTask().run()
      expect(keycloakAdminFake.users.has(who.subject)).toBe(false)
    })
  })

  describe('XC-3 between centres', () => {
    it("a centre's staff learn nothing of another centre: their preview says only hasLogin", async () => {
      const who = await person(['jih', 'sever'])
      const res = await api()
        .get(customerUrl(ERASURE_PREVIEW_PATH, await requireProfile('jih', who.accountId)))
        .set(getAuthHeader('test-centre-admin'))
      expect(Object.keys(res.body as object).sort()).toEqual(
        [
          'blockers',
          'creditMinor',
          'currency',
          'debtMinor',
          'hasLogin',
          'mergedProfiles',
          'passMinor',
          'payoutAllowed',
          'upcomingBookings',
        ].sort(),
      )
    })

    it('deleting at one centre never reaches a row of another', async () => {
      const who = await person(['jih', 'sever'])
      const sever = await requireProfile('sever', who.accountId)
      const before = await inCentre(db, SEVER, (tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: sever } }))
      await del('jih', ME_PROFILE, who).expect(200)
      expect(await inCentre(db, SEVER, (tx) => tx.customerProfile.findUniqueOrThrow({ where: { id: sever } }))).toEqual(
        before,
      )
    })
  })
})

/** Booted like `src/cron/account-erasure-finish.ts`: `PlatformCronModule`, not `AppModule`. */
describe('AccountErasureFinishTask', () => {
  it('runs from the cron root module, with nothing to do', async () => {
    const { context } = await createTestTaskContext(PlatformCronModule)
    const log = jest.spyOn(context.get(CustomLogger, { strict: false }), 'log')
    await context.get(AccountErasureFinishTask).run()
    expect(log).toHaveBeenCalledWith({
      message: 'Account erasures finished',
      code: 'ACCOUNT_ERASURE_FINISHED',
      unfinished: 0,
      finished: 0,
      removable: 0,
      removed: 0,
      failed: 0,
    })
    log.mockRestore()
    await context.close()
  })
})
