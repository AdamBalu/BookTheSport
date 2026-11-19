import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import request from 'supertest'

import { CentreKind, CentreStatus, StaffRole } from '../../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../../prisma/seed/identities.seed'
import { ActorContextStore } from '../../../src/auth/authorization/actor-context.store'
import { StaffRoleEnum } from '../../../src/auth/authorization/staff-role.enum'
import { CurrencyEnum, LanguageEnum } from '../../../src/centre/centre-context.enum'
import { ME_TAG, PROFILE_PATH } from '../../../src/customer/config'
import { ImportCliModule } from '../../../src/import/cli/import-cli.module'
import { GoliveService } from '../../../src/import/golive/golive.service'
import { IMPORT_STATUS_SETTLE_MS } from '../../../src/import/revert/revert.service'
import { StageService } from '../../../src/import/stage/stage.service'
import { GATEWAY_MODE_PATH, GATEWAY_MODE_PREVIEW_PATH, PAYMENT_GATEWAY_PATH } from '../../../src/payments/config'
import { CentreFactory } from '../../../src/platform/centres/centre-factory'
import { CENTRES_PATH, REACTIVATE_PATH } from '../../../src/platform/centres/config'
import { PlatformCentre, PlatformCentreMapper } from '../../../src/platform/centres/platform-centre.mapper'
import { PLATFORM_TAG } from '../../../src/platform/config'
import { PlatformCronModule } from '../../../src/platform/cron/platform-cron.module'
import { StaffRoleReconcileTask } from '../../../src/platform/cron/staff-role-reconcile.task'
import { PlatformDb } from '../../../src/platform/db/platform-db.service'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { PHOTOS_PATH, SITE_TAG } from '../../../src/site/config'
import { INVITATION_PATH, STAFF_TAG } from '../../../src/staff/config'
import { createTestApp, createTestTaskContext } from '../../create-app'
import { keycloakAdminFake } from '../../mocks/keycloak-admin.mock'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../../utils/centre.utils'
import { expectSignedIn } from '../../utils/security.utils'

const DAY_MS = 86_400_000
const STAFF = `/${STAFF_TAG}`
const ME = `/${ME_TAG}`
const MY_PROFILE = `/${ME_TAG}/${PROFILE_PATH}`
const GATEWAY_MODE = `/${PAYMENT_GATEWAY_PATH}/${GATEWAY_MODE_PATH}`
const GATEWAY_MODE_PREVIEW = `/${PAYMENT_GATEWAY_PATH}/${GATEWAY_MODE_PREVIEW_PATH}`
const PHOTOS = `/${SITE_TAG}/${PHOTOS_PATH}`
/** TRIAL_DOCUMENT_QUOTA_MB in test/config/.env.test. */
const TRIAL_DOCUMENT_QUOTA_BYTES = 20 * 1024 * 1024
const snapshotsUrl = (centreId: string) => `/${PLATFORM_TAG}/centres/${centreId}/snapshots`

const TRIAL_RESTRICTED = { statusCode: 409, code: 'TRIAL_RESTRICTED', message: 'A trial centre cannot do this.' }
const TRIAL_ACCOUNT_ELSEWHERE = {
  statusCode: 403,
  code: 'TRIAL_ACCOUNT_ELSEWHERE',
  message: 'This trial account can only be used in its own trial centre.',
}
const TWO_FACTOR_REQUIRED = {
  statusCode: 403,
  code: 'TWO_FACTOR_REQUIRED',
  message: 'Staff routes require a sign-in with two factors.',
}
const CENTRE_SUSPENDED = { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }

const PROFILE_BODY = {
  firstName: 'Zkušební',
  lastName: 'Správce',
  phone: null,
  language: LanguageEnum.CS,
  acceptTerms: true,
  marketingConsent: false,
}

interface Trial {
  id: string
  slug: string
  subject: string
  email: string
  accountId: string
  memberId: string
}

const daysFromNow = (days: number): Date => new Date(Date.now() + days * DAY_MS)

/** A platform admin with 2FA, as on the console's routes: `CentreFactory` writes its platform audit entry as one. */
const asPlatformAdmin = <T>(context: INestApplicationContext, fn: () => Promise<T>): Promise<T> =>
  context.get(ClsService).run(() => {
    context.get(ActorContextStore, { strict: false }).set({
      subject: TEST_IDENTITIES['test-platform-admin'].subject,
      email: TEST_IDENTITIES['test-platform-admin'].email,
      emailVerified: true,
      twoFactor: true,
      platformAdmin: true,
      staff: null,
      support: null,
    })
    return fn()
  })

/**
 * Trial design §3.2, §6 "Access" and "Restrictions" (PLT-5, S2/S3): the OTP exemption holds only for a live trial's own
 * account without the `staff` role, the account is confined to its trial, and a trial centre refuses what would reach real
 * people or real money. The fixtures are what provisioning writes: the centre through `CentreFactory`, the mirrored
 * account with `trialCentreId`, and its activated-on-sign-in `centre_admin` membership.
 */
describe('Trial access', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let counter = 0

  beforeAll(async () => {
    app = await createTestApp({
      imports: [ImportCliModule],
      providers: [{ provide: IMPORT_STATUS_SETTLE_MS, useValue: 0 }],
    })
    db = await seedTestCentres(app)
    await seedIdentities(db)
  }, 180_000)

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  const createCentre = (trialExpiresAt: Date, customDomain: string | null = null): Promise<PlatformCentre> =>
    asPlatformAdmin(app, async () => {
      counter += 1
      const updatedBy = await accountIdOf(db, 'test-platform-admin')
      const data = app.get(PlatformCentreMapper).createCentreFromDto(
        {
          name: `Zkušební centrum ${String(counter)}`,
          slug: `trial-access${String(counter)}`,
          customDomain,
          addressStreet: 'Ukázková 1',
          addressPostalCode: '602 00',
          addressCity: 'Brno',
          firstAdminEmail: 'nikdo@example.test',
          currency: CurrencyEnum.CZK,
          defaultLanguage: LanguageEnum.CS,
          timezone: 'Europe/Prague',
        },
        { updatedBy },
      )
      return app
        .get(PlatformDb)
        .run((tx) =>
          app
            .get(CentreFactory)
            .create(
              tx,
              data,
              { kind: 'platformAdmin', accountId: updatedBy },
              { kind: CentreKind.trial, trialExpiresAt },
            ),
        )
    })

  const trial = async (expiresInDays = 14): Promise<Trial> => {
    const centre = await createCentre(daysFromNow(expiresInDays))
    const subject = randomUUID()
    const email = `${centre.slug}@trial.bookthesport.test`
    const account = await db.userAccount.create({
      data: { keycloakSubject: subject, email, trialCentreId: centre.id },
      select: { id: true },
    })
    const member = await inCentre(db, centre.id, (tx) =>
      tx.staffMember.create({
        data: {
          centreId: centre.id,
          userAccountId: account.id,
          role: StaffRole.centre_admin,
          canRefund: true,
          canExport: true,
          updatedBy: account.id,
        },
        select: { id: true },
      }),
    )
    return { id: centre.id, slug: centre.slug, subject, email, accountId: account.id, memberId: member.id }
  }

  /** What Keycloak issues a trial account: a password sign-in, no realm role (so no OTP form, ADR-0017). */
  const trialToken = (t: Trial) =>
    getAuthHeader('test-customer', { subject: t.subject, email: t.email, twoFactor: false })

  describe('[GET] /staff (the OTP exemption, S2)', () => {
    it('lets the trial admin onto its own staff routes without OTP', async () => {
      const t = await trial()
      const res = await api().get(centreUrl(t.slug, STAFF)).set(trialToken(t))
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: {
          data: [
            {
              id: t.memberId,
              firstName: null,
              lastName: null,
              email: t.email,
              accountErased: false,
              role: StaffRoleEnum.CENTRE_ADMIN,
              canRefund: true,
              canExport: true,
              twoFactorActive: false,
              lastSignInAt: null,
              invitationSentAt: null,
              deactivatedAt: null,
            },
          ],
          pageSize: 50,
          pageNumber: 0,
          pageCount: 1,
          total: 1,
        },
      })
    })

    it('answers 401 without a token and with a garbage one', async () => {
      const t = await trial()
      await expectSignedIn(app, 'get', centreUrl(t.slug, STAFF))
    })

    it("keeps 403 TWO_FACTOR_REQUIRED for a real centre's admin without OTP, and lets the same admin in with it", async () => {
      const url = centreUrl('jih', STAFF)
      const noOtp = await api()
        .get(url)
        .set(getAuthHeader('test-centre-admin', { twoFactor: false }))
      expect({ status: noOtp.status, body: noOtp.body }).toEqual({ status: 403, body: TWO_FACTOR_REQUIRED })
      const otp = await api().get(url).set(getAuthHeader('test-centre-admin'))
      expect(otp.status).toBe(200)
    })

    it('answers the unknown-route 404 to a trial admin at another trial', async () => {
      const [own, other] = [await trial(), await trial()]
      const res = await api().get(centreUrl(other.slug, STAFF)).set(trialToken(own))
      expect({ status: res.status, body: res.body }).toEqual({
        status: 404,
        body: { statusCode: 404, code: 'NOT_FOUND', message: `Cannot GET ${centreUrl(other.slug, STAFF)}` },
      })
    })

    it('applies the OTP rule to a trial account whose token holds the staff role', async () => {
      const t = await trial()
      const staffToken = getAuthHeader('test-reception', { subject: t.subject, email: t.email, twoFactor: false })
      const res = await api().get(centreUrl(t.slug, STAFF)).set(staffToken)
      expect({ status: res.status, body: res.body }).toEqual({ status: 403, body: TWO_FACTOR_REQUIRED })
    })

    it("never exempts another account at a trial: a platform admin's token without OTP is the 404", async () => {
      const t = await trial()
      const res = await api()
        .get(centreUrl(t.slug, STAFF))
        .set(getAuthHeader('test-platform-admin', { twoFactor: false }))
      expect(res.status).toBe(404)
    })

    it('answers an expired trial as suspended, before its lifecycle task has run', async () => {
      const t = await trial(14)
      await db.centre.update({ where: { id: t.id }, data: { trialExpiresAt: daysFromNow(-1) } })
      // A fresh slug lookup: this centre was never resolved before, so the resolver reads the expiry just written.
      const res = await api().get(centreUrl(t.slug, STAFF)).set(trialToken(t))
      expect({ status: res.status, body: res.body }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
    })

    it('answers a suspended trial as suspended', async () => {
      const t = await trial()
      await db.centre.update({
        where: { id: t.id },
        data: { status: CentreStatus.suspended, suspendedAt: new Date() },
      })
      const res = await api().get(centreUrl(t.slug, STAFF)).set(trialToken(t))
      expect({ status: res.status, body: res.body }).toEqual({ status: 503, body: CENTRE_SUSPENDED })
    })
  })

  describe('[GET] /me (S3, activation)', () => {
    it("activates the trial admin's membership on the first sign-in, with no OTP", async () => {
      const t = await trial()
      const res = await api().get(centreUrl(t.slug, ME)).set(trialToken(t))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(
        expect.objectContaining({
          twoFactor: false,
          platformAdmin: false,
          support: null,
          staff: { staffMemberId: t.memberId, role: StaffRoleEnum.CENTRE_ADMIN, canRefund: true, canExport: true },
        }),
      )
      const member = await inCentre(db, t.id, (tx) =>
        tx.staffMember.findUniqueOrThrow({ where: { id: t.memberId }, select: { activatedAt: true } }),
      )
      expect(member.activatedAt).toEqual(expect.any(Date))
    })

    it('refuses the trial account at a real centre as a customer, both on me and on the sign-up', async () => {
      const t = await trial()
      const me = await api().get(centreUrl('jih', ME)).set(trialToken(t))
      expect({ status: me.status, body: me.body }).toEqual({ status: 403, body: TRIAL_ACCOUNT_ELSEWHERE })
      const signUp = await api().post(centreUrl('jih', MY_PROFILE)).set(trialToken(t)).send(PROFILE_BODY)
      expect({ status: signUp.status, body: signUp.body }).toEqual({ status: 403, body: TRIAL_ACCOUNT_ELSEWHERE })
      const profiles = await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.customerProfile.count({ where: { centreId: CENTRE_IDS.jih, userAccountId: t.accountId } }),
      )
      expect(profiles).toBe(0)
    })

    it('refuses a trial account not yet confined to its trial everywhere, mirrored or not (review HIGH 1)', async () => {
      // What the 202's credentials were before provisioning step 4: a trial username, no `trialCentreId` yet.
      const own = await trial()
      const mirrored = { subject: randomUUID(), email: `pre${String(counter)}@trial.bookthesport.test` }
      const { id: accountId } = await db.userAccount.create({
        data: { keycloakSubject: mirrored.subject, email: mirrored.email },
        select: { id: true },
      })
      const unmirrored = { subject: randomUUID(), email: `PRE${String(counter)}x@Trial.BookTheSport.test` }
      const tokenOf = (identity: { subject: string; email: string }) =>
        getAuthHeader('test-customer', { ...identity, twoFactor: false })

      for (const slug of ['jih', own.slug]) {
        for (const identity of [mirrored, unmirrored]) {
          const me = await api().get(centreUrl(slug, ME)).set(tokenOf(identity))
          expect({ status: me.status, body: me.body }).toEqual({ status: 403, body: TRIAL_ACCOUNT_ELSEWHERE })
          const signUp = await api().post(centreUrl(slug, MY_PROFILE)).set(tokenOf(identity)).send(PROFILE_BODY)
          expect({ status: signUp.status, body: signUp.body }).toEqual({ status: 403, body: TRIAL_ACCOUNT_ELSEWHERE })
        }
      }
      // Nothing was written for them at the real centre: no profile, no account mirror for the unmirrored one.
      const profiles = await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.customerProfile.count({ where: { centreId: CENTRE_IDS.jih, userAccountId: accountId } }),
      )
      expect(profiles).toBe(0)
      expect(await db.userAccount.count({ where: { keycloakSubject: unmirrored.subject } })).toBe(0)
    })

    it('refuses the trial account at another trial as a customer', async () => {
      const [own, other] = [await trial(), await trial()]
      const res = await api().get(centreUrl(other.slug, ME)).set(trialToken(own))
      expect({ status: res.status, body: res.body }).toEqual({ status: 403, body: TRIAL_ACCOUNT_ELSEWHERE })
    })

    it('leaves a real customer at a real centre as it was', async () => {
      const res = await api().get(centreUrl('jih', ME)).set(getAuthHeader('test-customer'))
      expect(res.status).toBe(200)
    })
  })

  describe('[POST] /staff (invitations, S4)', () => {
    const invite = (email: string) => ({
      firstName: 'Nový',
      lastName: 'Kolega',
      email,
      role: StaffRoleEnum.RECEPTION,
      canRefund: false,
      canExport: false,
    })

    it('answers 409 TRIAL_RESTRICTED on a trial centre, before any Keycloak call', async () => {
      const t = await trial()
      const res = await api().post(centreUrl(t.slug, STAFF)).set(trialToken(t)).send(invite('kolega@example.test'))
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
      expect(keycloakAdminFake.calls).toEqual([])
      expect(keycloakAdminFake.findByEmail('kolega@example.test')).toBeUndefined()
    })

    it('answers 409 TRIAL_RESTRICTED for a trial account invited at a real centre, without granting it staff', async () => {
      const t = await trial()
      keycloakAdminFake.addUser({ id: t.subject, email: t.email, emailVerified: true })
      const res = await api()
        .post(centreUrl('jih', STAFF))
        .set(getAuthHeader('test-centre-admin'))
        .send(invite(t.email))
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
      expect(keycloakAdminFake.users.get(t.subject)?.realmRoles).toEqual([])
      const memberships = await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.staffMember.count({ where: { centreId: CENTRE_IDS.jih, userAccountId: t.accountId } }),
      )
      expect(memberships).toBe(0)
    })

    it("refuses a resend of the trial admin's own invitation (it would grant staff)", async () => {
      const t = await trial()
      const res = await api()
        .post(centreUrl(t.slug, `${STAFF}/${t.memberId}/${INVITATION_PATH}`))
        .set(trialToken(t))
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
      expect(keycloakAdminFake.calls).toEqual([])
    })
  })

  describe('going live (S6)', () => {
    it('answers 409 TRIAL_RESTRICTED to the live switch and its preview of a trial', async () => {
      const t = await trial()
      const live = await api().patch(centreUrl(t.slug, GATEWAY_MODE)).set(trialToken(t)).send({ testMode: false })
      expect({ status: live.status, body: live.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
      const preview = await api().get(centreUrl(t.slug, GATEWAY_MODE_PREVIEW)).set(trialToken(t))
      expect({ status: preview.status, body: preview.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
    })

    it("keeps a real centre's switch answering as before (no gateway connected: 404)", async () => {
      const res = await api().get(centreUrl('sever', GATEWAY_MODE_PREVIEW)).set(getAuthHeader('test-sever-admin'))
      expect(res.status).not.toBe(409)
    })

    it('refuses golive for a trial', async () => {
      const t = await trial()
      await expect(
        app
          .get(ClsService)
          .run(() => app.get(GoliveService).run({ centreSlug: t.slug, confirm: true, dropPending: false })),
      ).rejects.toMatchObject({ code: 'TRIAL_RESTRICTED', message: 'A trial centre cannot go live.' })
    })
  })

  describe('custom domain, import, snapshots (S1, S5)', () => {
    it('refuses a trial with a custom domain, and creates nothing', async () => {
      const domain = 'zkusebni.example.test'
      await expect(createCentre(daysFromNow(14), domain)).rejects.toMatchObject({
        code: TRIAL_RESTRICTED.code,
        message: TRIAL_RESTRICTED.message,
      })
      expect(await db.centre.count({ where: { customDomain: domain } })).toBe(0)
    })

    it('refuses an import into a trial before it reads the grant or the folder', async () => {
      const t = await trial()
      await expect(
        app.get(ClsService).run(() =>
          app.get(StageService).run({
            centreSlug: t.slug,
            sourceLabel: 'fake',
            grantId: randomUUID(),
            dir: 'does-not-exist',
          }),
        ),
      ).rejects.toMatchObject({ code: 'TRIAL_RESTRICTED', message: 'A trial centre takes no import.' })
    })

    it('answers 409 TRIAL_RESTRICTED to a snapshot of a trial, and writes no row', async () => {
      const t = await trial()
      const res = await api()
        .post(snapshotsUrl(t.id))
        .set({ Host: platformHost, ...platformAdminToken() })
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: TRIAL_RESTRICTED })
      expect(await db.centreSnapshot.count({ where: { centreId: t.id } })).toBe(0)
    })

    it('answers 404 to reactivating a trial the purge has marked, and leaves it suspended (review LOW 3)', async () => {
      const t = await trial(-4)
      await db.centre.update({
        where: { id: t.id },
        data: { status: CentreStatus.suspended, suspendedAt: daysFromNow(-4), deletedAt: new Date() },
      })
      const res = await api()
        .post(`/${PLATFORM_TAG}/${CENTRES_PATH}/${t.id}/${REACTIVATE_PATH}`)
        .set({ Host: platformHost, ...platformAdminToken() })
      expect(res.status).toBe(404)
      expect(await db.centre.findUniqueOrThrow({ where: { id: t.id }, select: { status: true } })).toEqual({
        status: CentreStatus.suspended,
      })
    })

    it('answers 413 TRIAL_STORAGE_FULL to an upload past TRIAL_DOCUMENT_QUOTA_MB, and takes one that fits', async () => {
      const t = await trial()
      const photo = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#1D4ED8' } })
        .png()
        .toBuffer()
      const upload = () => api().post(centreUrl(t.slug, PHOTOS)).set(trialToken(t)).attach('file', photo, 'photo.png')
      const fillerId = randomUUID()
      const filler = await inCentre(db, t.id, (tx) =>
        tx.document.create({
          data: {
            id: fillerId,
            centreId: t.id,
            kind: 'centre_photo',
            sensitivity: 'public',
            storageKey: `${t.id}/${fillerId}.webp`,
            contentType: 'image/webp',
            byteSize: TRIAL_DOCUMENT_QUOTA_BYTES - 100,
            sha256: 'f'.repeat(64),
          },
          select: { id: true },
        }),
      )

      const full = await upload()
      expect({ status: full.status, body: full.body }).toEqual({
        status: 413,
        body: { statusCode: 413, code: 'TRIAL_STORAGE_FULL', message: 'The trial centre has no room for more files.' },
      })
      expect(await inCentre(db, t.id, (tx) => tx.document.count())).toBe(1)

      await inCentre(db, t.id, (tx) => tx.document.delete({ where: { id: filler.id } }))
      expect((await upload()).status).toBe(201)
    })
  })
})

/** Booted like `src/cron/staff-role-reconcile.ts`: `PlatformCronModule`, not `AppModule`. */
describe('Trial access: StaffRoleReconcileTask', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  const subject = randomUUID()

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(PlatformCronModule, async (owner) => {
      await seedCentres(owner)
      await seedIdentities(owner)
    }))
  })

  afterAll(async () => {
    await context.close()
  })

  it('never grants staff to an activated trial admin, and never asks Keycloak about it', async () => {
    keycloakAdminFake.reset()
    const centre = await db.centre.create({
      data: {
        slug: 'trial-reconcile',
        name: 'Zkušební centrum',
        currency: 'CZK',
        defaultLanguage: 'cs',
        kind: CentreKind.trial,
        trialExpiresAt: daysFromNow(14),
      },
      select: { id: true },
    })
    const email = 'reconcile@trial.bookthesport.test'
    const account = await db.userAccount.create({
      data: { keycloakSubject: subject, email, trialCentreId: centre.id },
      select: { id: true },
    })
    await inCentre(db, centre.id, (tx) =>
      tx.staffMember.create({
        data: {
          centreId: centre.id,
          userAccountId: account.id,
          role: StaffRole.centre_admin,
          activatedAt: new Date(),
          updatedBy: account.id,
        },
      }),
    )
    keycloakAdminFake.addUser({ id: subject, email, emailVerified: true })
    const asked: (string | undefined)[] = []
    keycloakAdminFake.beforeCall = (_operation, userId) => {
      asked.push(userId)
      return Promise.resolve()
    }
    try {
      await context.get(StaffRoleReconcileTask).run()
    } finally {
      keycloakAdminFake.beforeCall = null
    }
    expect(asked).not.toContain(subject)
    expect(asked.length).toBeGreaterThan(0)
    expect(keycloakAdminFake.users.get(subject)?.realmRoles).toEqual([])
  })
})
