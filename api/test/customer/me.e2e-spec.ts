import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { GroupJoinRule, GroupMembershipSource, GroupValidityKind } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { addDays, fromLocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { MARKETING_CONSENT_PATH, ME_TAG, PROFILE_PATH } from '../../src/customer/config'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectSignedIn } from '../utils/security.utils'
import { createCustomerTestApp } from './customer-app'

const ME_PATH = `/${ME_TAG}`
const PROFILE = `/${ME_TAG}/${PROFILE_PATH}`
const MARKETING = `/${ME_TAG}/${MARKETING_CONSENT_PATH}`
const JIH_CUSTOMER_PROFILE = 'c2000000-0000-4000-8000-000000000101'
const SEVER_CUSTOMER_PROFILE = 'c2000000-0000-4000-8000-000000000102'
const WALK_IN_PROFILE = 'c2000000-0000-4000-8000-000000000201'
const CLAIM_PROFILE = 'c2000000-0000-4000-8000-000000000202'

const onboarding = {
  firstName: 'Nová',
  lastName: 'Zákaznice',
  phone: null,
  language: 'cs',
  acceptTerms: true,
  marketingConsent: false,
}

describe('MeController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = (path: string) => centreUrl('jih', path)
  const sever = (path: string) => centreUrl('sever', path)
  const accountOf = (identity: TestUsername) =>
    db.userAccount.findUniqueOrThrow({ where: { keycloakSubject: TEST_IDENTITIES[identity].subject } })
  const consentsOf = (customerProfileId: string) =>
    db.consentRecord.findMany({
      where: { customerProfileId },
      orderBy: { id: 'asc' },
      select: { kind: true, granted: true, source: true, termsVersion: true },
    })

  describe('security', () => {
    it.each([
      ['get', ME_PATH],
      ['post', PROFILE],
      ['patch', PROFILE],
      ['put', MARKETING],
    ] as const)('[%s] %s answers 401 without a valid token', async (method, path) => {
      await expectSignedIn(app, method, jih(path))
    })
  })

  describe(`[GET] ${ME_PATH}`, () => {
    it('shows test-customer its own profile per centre (jih vs sever)', async () => {
      const resJih = await api().get(jih(ME_PATH)).set(getAuthHeader('test-customer'))
      expect(resJih.status).toBe(200)
      expect(resJih.body).toEqual({
        account: {
          id: (await accountOf('test-customer')).id,
          email: TEST_IDENTITIES['test-customer'].email,
          emailVerified: true,
          firstName: 'Test',
          lastName: 'test-customer',
        },
        profile: {
          id: JIH_CUSTOMER_PROFILE,
          customerNumber: expect.stringMatching(/^\d{6,}$/),
          firstName: 'Jana',
          lastName: 'Nováková',
          email: TEST_IDENTITIES['test-customer'].email,
          phone: '+420604123456',
          language: 'cs',
          marketingConsent: false,
          preferredPickMode: null,
          documentStatuses: [],
          reminderEmails: true,
          reminderLeadHours: 24,
        },
        claimableProfile: false,
        staff: null,
        platformAdmin: false,
        twoFactor: false,
        support: null,
      })
      const resSever = await api().get(sever(ME_PATH)).set(getAuthHeader('test-customer'))
      expect(resSever.status).toBe(200)
      expect(resSever.body.profile).toEqual({
        id: SEVER_CUSTOMER_PROFILE,
        customerNumber: expect.stringMatching(/^\d{6,}$/),
        firstName: 'Jana',
        lastName: 'Novakova',
        email: TEST_IDENTITIES['test-customer'].email,
        phone: '+421905123456',
        language: 'en',
        marketingConsent: false,
        preferredPickMode: null,
        documentStatuses: [],
        reminderEmails: true,
        reminderLeadHours: 24,
      })
    })

    it('mirrors the token name into the account and creates no second account on a repeat', async () => {
      await api().get(jih(ME_PATH)).set(getAuthHeader('test-customer')).expect(200)
      const accounts = await db.userAccount.count({ where: { email: TEST_IDENTITIES['test-customer'].email } })
      expect(accounts).toBe(1)
    })

    it("creates exactly one account when a new subject's first calls arrive in parallel", async () => {
      const subject = randomUUID()
      const email = 'parallel.first@example.com'
      const header = getAuthHeader('test-claimer', { subject, email })
      const responses = await Promise.all(Array.from({ length: 5 }, () => api().get(jih(ME_PATH)).set(header)))
      expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 200])
      const accounts = await db.userAccount.findMany({ where: { keycloakSubject: subject }, select: { id: true } })
      expect(accounts).toEqual([{ id: expect.any(String) }])
      expect(responses.map((res) => (res.body as { account: { id: string } }).account.id)).toEqual(
        Array.from({ length: 5 }, () => accounts[0]?.id),
      )
    })

    it('shows staff their membership with effective grants, and records the 2FA sign-in', async () => {
      const reception = await api().get(jih(ME_PATH)).set(getAuthHeader('test-reception-refund'))
      expect(reception.status).toBe(200)
      expect(reception.body).toEqual(
        expect.objectContaining({
          profile: null,
          staff: { staffMemberId: expect.any(String), role: 'reception', canRefund: true, canExport: true },
          twoFactor: true,
        }),
      )
      const admin = await api().get(jih(ME_PATH)).set(getAuthHeader('test-centre-admin'))
      expect(admin.body.staff).toEqual({
        staffMemberId: expect.any(String),
        role: 'centre_admin',
        canRefund: true,
        canExport: true,
      })
      const member = await db.staffMember.findFirstOrThrow({
        where: { userAccountId: (await accountOf('test-centre-admin')).id },
      })
      expect(Math.abs((member.lastSignInAt?.getTime() ?? 0) - Date.now())).toBeLessThan(5_000) // token auth_time
    })

    it('activates an invited member on the first sign-in with two factors, not before', async () => {
      const where = { userAccountId: (await accountOf('test-invited-reception')).id }
      await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-invited-reception', { twoFactor: false }))
        .expect(200)
      expect((await db.staffMember.findFirstOrThrow({ where })).activatedAt).toBeNull()
      await api().get(jih(ME_PATH)).set(getAuthHeader('test-invited-reception')).expect(200)
      expect((await db.staffMember.findFirstOrThrow({ where })).activatedAt).toEqual(expect.any(Date))
    })

    it('tells test-claimer about its desk profile only with a verified e-mail', async () => {
      const verified = await api().get(jih(ME_PATH)).set(getAuthHeader('test-claimer'))
      expect(verified.body).toEqual(expect.objectContaining({ profile: null, claimableProfile: true }))
      const unverified = await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-claimer', { emailVerified: false }))
      expect(unverified.body).toEqual(
        expect.objectContaining({
          claimableProfile: false,
          account: expect.objectContaining({ emailVerified: false }),
        }),
      )
    })

    it('answers 409 ACCOUNT_CONFLICT when another subject holds the e-mail', async () => {
      const res = await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-platform-admin', { email: TEST_IDENTITIES['test-customer'].email }))
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'ACCOUNT_CONFLICT',
        message: 'Another account already uses this e-mail address.',
      })
    })

    it('moves lastSignInAt only forward, and leaves it alone without auth_time (password grant)', async () => {
      const where = { userAccountId: (await accountOf('test-reception')).id }
      const lastSignIn = async () => (await db.staffMember.findFirstOrThrow({ where })).lastSignInAt
      const now = Math.floor(Date.now() / 1_000)
      await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-reception', { authTime: now }))
        .expect(200)
      expect(await lastSignIn()).toEqual(new Date(now * 1_000))
      await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-reception', { authTime: now - 3_600 }))
        .expect(200)
      expect(await lastSignIn()).toEqual(new Date(now * 1_000))
      await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-reception', { authTime: null }))
        .expect(200)
      expect(await lastSignIn()).toEqual(new Date(now * 1_000))
    })

    describe('document statuses (STU-2)', () => {
      const STUDENTI = 'd0000000-0000-4000-8000-000000000011'
      const ZTP = 'd0000000-0000-4000-8000-000000000012'
      const MEMBERS = 'd0000000-0000-4000-8000-000000000013'
      const STUDENTS_SEVER = 'd0000000-0000-4000-8000-000000000014'
      const JIH = CENTRE_IDS.jih
      const SEVER = CENTRE_IDS.sever
      const today = todayIn('Europe/Prague')

      const statuses = async () => {
        const res = await api().get(jih(ME_PATH)).set(getAuthHeader('test-customer')).expect(200)
        return res.body.profile.documentStatuses
      }
      const member = (
        groupId: string,
        validUntil: string | null,
        extra: {
          centreId?: string
          profileId?: string
          source?: GroupMembershipSource
          validFrom?: string
          revokedAt?: Date
        } = {},
      ) => {
        const { centreId = JIH, profileId = JIH_CUSTOMER_PROFILE, validFrom, ...rest } = extra
        return inCentre(db, centreId, (tx) =>
          tx.customerGroupMembership.create({
            data: {
              centreId,
              groupId,
              customerProfileId: profileId,
              source: GroupMembershipSource.desk_verified,
              validFrom: fromLocalDate(validFrom ?? addDays(today, -500)),
              validUntil: validUntil === null ? null : fromLocalDate(validUntil),
              ...rest,
            },
          }),
        )
      }

      beforeAll(async () => {
        const document = { joinRule: GroupJoinRule.desk_verified, validityKind: GroupValidityKind.document }
        await inCentre(db, JIH, (tx) =>
          tx.customerGroup.createMany({
            data: [
              { id: STUDENTI, centreId: JIH, name: 'Studenti', sortOrder: 2, ...document },
              { id: ZTP, centreId: JIH, name: 'ZTP', sortOrder: 1, ...document },
              {
                id: MEMBERS,
                centreId: JIH,
                name: 'Členové',
                sortOrder: 3,
                joinRule: GroupJoinRule.manual,
                validityKind: GroupValidityKind.permanent,
              },
            ],
          }),
        )
        await inCentre(db, SEVER, (tx) =>
          tx.customerGroup.create({
            data: { id: STUDENTS_SEVER, centreId: SEVER, name: 'Students', sortOrder: 1, ...document },
          }),
        )
      })

      afterEach(async () => {
        for (const centreId of [JIH, SEVER])
          await inCentre(db, centreId, (tx) => tx.customerGroupMembership.deleteMany({ where: { centreId } }))
      })

      afterAll(async () => {
        await inCentre(db, JIH, (tx) =>
          tx.customerGroup.deleteMany({ where: { id: { in: [STUDENTI, ZTP, MEMBERS] } } }),
        )
        await inCentre(db, SEVER, (tx) => tx.customerGroup.deleteMany({ where: { id: STUDENTS_SEVER } }))
      })

      it("lists a valid status with its date, in the groups' display order", async () => {
        const until = addDays(today, 200)
        await member(STUDENTI, until)
        await member(ZTP, null)

        expect(await statuses()).toEqual([
          { groupId: ZTP, groupName: 'ZTP', validUntil: null, expired: false },
          { groupId: STUDENTI, groupName: 'Studenti', validUntil: until, expired: false },
        ])
      })

      it('a status ending today is still valid', async () => {
        await member(STUDENTI, today)

        expect(await statuses()).toEqual([
          { groupId: STUDENTI, groupName: 'Studenti', validUntil: today, expired: false },
        ])
      })

      it('an expired status is marked for 365 days, then it is gone', async () => {
        const until = addDays(today, -365)
        await member(STUDENTI, until)
        await member(ZTP, addDays(today, -366))

        expect(await statuses()).toEqual([
          { groupId: STUDENTI, groupName: 'Studenti', validUntil: until, expired: true },
        ])
      })

      it('a renewal by a later row shows the later date, not the expired one', async () => {
        const until = addDays(today, 90)
        await member(STUDENTI, addDays(today, -10))
        await member(STUDENTI, until, { validFrom: addDays(today, -5) })

        expect(await statuses()).toEqual([
          { groupId: STUDENTI, groupName: 'Studenti', validUntil: until, expired: false },
        ])
      })

      it('leaves out a claim, a revoked status, a status not begun and any other kind of group', async () => {
        await member(STUDENTI, addDays(today, 30), { source: GroupMembershipSource.customer_claimed })
        await member(ZTP, addDays(today, 30), { revokedAt: new Date() })
        await member(MEMBERS, null, { source: GroupMembershipSource.manual })

        expect(await statuses()).toEqual([])

        await member(ZTP, addDays(today, 60), { validFrom: addDays(today, 31) })
        expect(await statuses()).toEqual([])
      })

      it('shows only this customer at this centre', async () => {
        await member(STUDENTI, addDays(today, 30), { profileId: CLAIM_PROFILE })
        await member(STUDENTS_SEVER, addDays(today, 30), { centreId: SEVER, profileId: SEVER_CUSTOMER_PROFILE })

        expect(await statuses()).toEqual([])
      })

      it('PATCH answers with the status too', async () => {
        const until = addDays(today, 30)
        await member(STUDENTI, until)

        const res = await api().patch(jih(PROFILE)).set(getAuthHeader('test-customer')).send({}).expect(200)

        expect(res.body.documentStatuses).toEqual([
          { groupId: STUDENTI, groupName: 'Studenti', validUntil: until, expired: false },
        ])
      })
    })

    describe('profile e-mail sync', () => {
      const profileEmail = async () =>
        (await db.customerProfile.findUniqueOrThrow({ where: { id: JIH_CUSTOMER_PROFILE } })).emailNormalized

      afterEach(async () => {
        await seedIdentities(db)
      })

      it('follows a new verified sign-in e-mail', async () => {
        const res = await api()
          .get(jih(ME_PATH))
          .set(getAuthHeader('test-customer', { email: 'Jana.New@Example.com' }))
        expect(res.status).toBe(200)
        expect(res.body.profile.email).toBe('jana.new@example.com')
        expect(await profileEmail()).toBe('jana.new@example.com')
      })

      it('never syncs an unverified e-mail', async () => {
        await api()
          .get(jih(ME_PATH))
          .set(getAuthHeader('test-customer', { email: 'unverified@example.com', emailVerified: false }))
          .expect(200)
        expect(await profileEmail()).toBe(TEST_IDENTITIES['test-customer'].email)
      })

      it('skips and logs an e-mail another profile at this centre has', async () => {
        await db.customerProfile.create({
          data: { centreId: CENTRE_IDS.jih, emailNormalized: 'desk-only@example.com', language: 'cs' },
        })
        const warn = jest.spyOn(app.get(CustomLogger), 'warn')
        const res = await api()
          .get(jih(ME_PATH))
          .set(getAuthHeader('test-customer', { email: 'desk-only@example.com' }))
        expect(res.status).toBe(200)
        expect(res.body.profile.email).toBe(TEST_IDENTITIES['test-customer'].email)
        expect(warn).toHaveBeenCalledWith({
          message: 'Profile e-mail not synced: another profile at this centre has it.',
          code: 'PROFILE_EMAIL_CONFLICT',
          customerProfileId: JIH_CUSTOMER_PROFILE,
        })
        warn.mockRestore()
      })
    })

    it('refuses to sync a token without an e-mail', async () => {
      const res = await api()
        .get(jih(ME_PATH))
        .set(getAuthHeader('test-platform-admin', { email: '' }))
      expect(res.status).toBe(403)
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED')
    })
  })

  describe(`[POST] ${PROFILE}`, () => {
    it('rejects an empty body with every validation message', async () => {
      const res = await api().post(jih(PROFILE)).set(getAuthHeader('test-platform-admin')).send({})
      expect(res.status).toBe(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: [
          'phone must be string or null, string must have at most 32 characters.',
          'language must be one of the following values: cs, en',
          'acceptTerms must be one of the following values: true',
          'marketingConsent must be a boolean value',
          'firstName must be longer than or equal to 1 characters',
          'firstName must be a string',
          'lastName must be longer than or equal to 1 characters',
          'lastName must be a string',
        ],
      })
    })

    it('rejects unknown and mass-assigned properties, and terms not accepted', async () => {
      const res = await api()
        .post(jih(PROFILE))
        .set(getAuthHeader('test-platform-admin'))
        .send({ ...onboarding, acceptTerms: false, userAccountId: 'x', centreId: CENTRE_IDS.sever })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property userAccountId should not exist',
        'property centreId should not exist',
        'acceptTerms must be one of the following values: true',
      ])
    })

    it('answers 403 EMAIL_NOT_VERIFIED to an unverified e-mail', async () => {
      const res = await api()
        .post(jih(PROFILE))
        .set(getAuthHeader('test-platform-admin', { emailVerified: false }))
        .send(onboarding)
      expect(res.status).toBe(403)
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your e-mail address first.',
      })
    })

    it('answers 400 INVALID_PHONE and creates nothing', async () => {
      const res = await api()
        .post(jih(PROFILE))
        .set(getAuthHeader('test-platform-admin'))
        .send({ ...onboarding, phone: '123' })
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ statusCode: 400, code: 'INVALID_PHONE', message: 'The phone number is not valid.' })
      expect(
        await db.customerProfile.count({ where: { emailNormalized: TEST_IDENTITIES['test-platform-admin'].email } }),
      ).toBe(0)
    })

    it('creates a profile with its self person and the sign-up consents, once (Review Focus 2)', async () => {
      const header = getAuthHeader('test-platform-admin')
      const res = await api()
        .post(jih(PROFILE))
        .set(header)
        .send({ ...onboarding, phone: '+420 601 222 333', language: 'en', marketingConsent: true })
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        id: expect.any(String),
        customerNumber: expect.stringMatching(/^\d{6,}$/),
        firstName: 'Nová',
        lastName: 'Zákaznice',
        email: TEST_IDENTITIES['test-platform-admin'].email,
        phone: '+420601222333',
        language: 'en',
        marketingConsent: true,
        preferredPickMode: null,
        documentStatuses: [],
        reminderEmails: true,
        reminderLeadHours: 24,
        claimed: false,
        deskProfileHint: false,
      })
      expect(await consentsOf(res.body.id)).toEqual([
        { kind: 'terms', granted: true, source: 'sign_up', termsVersion: 1 },
        { kind: 'privacy', granted: true, source: 'sign_up', termsVersion: 1 },
        { kind: 'marketing', granted: true, source: 'sign_up', termsVersion: 1 },
      ])
      const again = await api().post(jih(PROFILE)).set(header).send(onboarding)
      expect(again.status).toBe(409)
      expect(again.body).toEqual({
        statusCode: 409,
        code: 'PROFILE_EXISTS',
        message: 'You already have a profile at this centre.',
      })
      const account = await accountOf('test-platform-admin')
      expect(await db.customerProfile.count({ where: { centreId: CENTRE_IDS.jih, userAccountId: account.id } })).toBe(1)
      const me = await api().get(jih(ME_PATH)).set(header)
      expect(me.body.profile).toEqual(expect.objectContaining({ id: res.body.id, marketingConsent: true }))
    })

    it('answers 409 PROFILE_EXISTS to test-customer, who has one', async () => {
      const res = await api().post(jih(PROFILE)).set(getAuthHeader('test-customer')).send(onboarding)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('PROFILE_EXISTS')
    })

    it('hints at the desk profile with the same phone, and links nothing (ADR-0008)', async () => {
      const res = await api()
        .post(jih(PROFILE))
        .set(getAuthHeader('test-reception'))
        .send({ ...onboarding, phone: '777 123 456' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual(
        expect.objectContaining({ claimed: false, deskProfileHint: true, phone: '+420777123456' }),
      )
      expect(res.body.id).not.toBe(WALK_IN_PROFILE)
      const walkIn = await db.customerProfile.findUniqueOrThrow({ where: { id: WALK_IN_PROFILE } })
      expect(walkIn.userAccountId).toBeNull()
    })

    it('claims the desk profile by a verified, mixed-case e-mail, keeping the desk names (Review Focus 3)', async () => {
      // The desk recorded a marketing consent; the customer declines it at onboarding.
      await db.consentRecord.create({
        data: {
          centreId: CENTRE_IDS.jih,
          customerProfileId: CLAIM_PROFILE,
          kind: 'marketing',
          granted: true,
          source: 'desk',
          givenAt: new Date('2026-10-01T10:00:00Z'),
        },
      })
      const res = await api()
        .post(jih(PROFILE))
        .set(getAuthHeader('test-claimer', { email: ' Test-Claimer@Example.COM ' }))
        .send({ ...onboarding, phone: '603 444 555' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        id: CLAIM_PROFILE,
        customerNumber: expect.stringMatching(/^\d{6,}$/),
        firstName: 'Klára',
        lastName: 'Dvořáková',
        email: TEST_IDENTITIES['test-claimer'].email,
        phone: '+420603444555',
        language: 'cs',
        marketingConsent: false,
        preferredPickMode: null,
        documentStatuses: [],
        reminderEmails: true,
        reminderLeadHours: 24,
        claimed: true,
        deskProfileHint: false,
      })
      const account = await accountOf('test-claimer')
      expect(await db.userAccount.count({ where: { email: TEST_IDENTITIES['test-claimer'].email } })).toBe(1)
      expect((await db.customerProfile.findUniqueOrThrow({ where: { id: CLAIM_PROFILE } })).userAccountId).toBe(
        account.id,
      )
      expect(await consentsOf(CLAIM_PROFILE)).toEqual([
        { kind: 'marketing', granted: true, source: 'desk', termsVersion: null },
        { kind: 'terms', granted: true, source: 'sign_up', termsVersion: 1 },
        { kind: 'privacy', granted: true, source: 'sign_up', termsVersion: 1 },
        { kind: 'marketing', granted: false, source: 'sign_up', termsVersion: 1 },
      ])
    })

    it('answers 409 ACCOUNT_CONFLICT when another account holds a profile with the e-mail here', async () => {
      // test-customer's sign-in e-mail moved away; test-invited-reception now signs in with the old one.
      const customer = TEST_IDENTITIES['test-customer']
      await db.userAccount.update({
        where: { keycloakSubject: customer.subject },
        data: { email: 'moved@example.com' },
      })
      try {
        const res = await api()
          .post(jih(PROFILE))
          .set(getAuthHeader('test-invited-reception', { email: customer.email }))
          .send(onboarding)
        expect(res.status).toBe(409)
        expect(res.body.code).toBe('ACCOUNT_CONFLICT')
      } finally {
        await seedIdentities(db)
      }
    })

    it('never claims, hints at or counts a merged desk profile (customers §7.1)', async () => {
      const email = 'merged-claim@example.com'
      const merged = await db.customerProfile.create({
        data: {
          centreId: CENTRE_IDS.jih,
          emailNormalized: email,
          phoneE164: '+420603777888',
          phoneRaw: '603 777 888',
          language: 'cs',
          mergedIntoId: WALK_IN_PROFILE,
          mergedAt: new Date('2026-10-30T09:00:00Z'),
          people: { create: { firstName: 'Sloučená', lastName: 'Zákaznice' } },
        },
      })
      const header = getAuthHeader('test-reception-refund', { email })
      const me = await api().get(jih(ME_PATH)).set(header)
      expect(me.body).toEqual(expect.objectContaining({ profile: null, claimableProfile: false }))
      const res = await api()
        .post(jih(PROFILE))
        .set(header)
        .send({ ...onboarding, phone: '603 777 888' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual(
        expect.objectContaining({ email, phone: '+420603777888', claimed: false, deskProfileHint: false }),
      )
      expect(res.body.id).not.toBe(merged.id)
      expect(await db.customerProfile.findUniqueOrThrow({ where: { id: merged.id } })).toEqual(
        expect.objectContaining({ userAccountId: null, mergedIntoId: WALK_IN_PROFILE, emailNormalized: email }),
      )
    })

    // T1 review: a merge that commits while the claim waits must not hand the merged duplicate to the new account.
    describe('a merge racing the claim', () => {
      const email = 'claim-race@example.com'
      let deskId: string

      beforeAll(async () => {
        deskId = (
          await db.customerProfile.create({
            data: {
              centreId: CENTRE_IDS.jih,
              emailNormalized: email,
              language: 'cs',
              people: { create: { firstName: 'Závodní', lastName: 'Zákaznice' } },
            },
          })
        ).id
      })

      afterEach(() => {
        jest.restoreAllMocks()
      })

      type LockTx = Parameters<CustomerProfileLock['share']>[0]
      /** The merge lands while the claim waits for its lock: inside the claim's own transaction, so it rolls back. */
      const mergeWhileWaiting = (tx: LockTx, id: string) =>
        tx.customerProfile.update({ where: { id }, data: { mergedIntoId: WALK_IN_PROFILE, mergedAt: new Date() } })
      const claim = () =>
        api()
          .post(jih(PROFILE))
          .set(getAuthHeader('test-claimer', { subject: randomUUID(), email }))
          .send(onboarding)

      it('takes the shared profile lock before the claim and answers 409 CUSTOMER_MERGED once merged', async () => {
        const lock = app.get(CustomerProfileLock)
        const share = lock.share.bind(lock)
        const spy = jest.spyOn(lock, 'share').mockImplementation(async (tx, id) => {
          await mergeWhileWaiting(tx, id)
          return share(tx, id)
        })
        const res = await claim()
        expect(spy).toHaveBeenCalledWith(expect.anything(), deskId)
        expect(res.status).toBe(409)
        expect(res.body).toEqual(expect.objectContaining({ code: 'CUSTOMER_MERGED', details: [WALK_IN_PROFILE] }))
        expect(await db.customerProfile.findUniqueOrThrow({ where: { id: deskId } })).toEqual(
          expect.objectContaining({ userAccountId: null, mergedIntoId: null }),
        )
      })

      it('claims only a live row: a merged one past the lock answers 409 PROFILE_EXISTS', async () => {
        jest.spyOn(app.get(CustomerProfileLock), 'share').mockImplementation(async (tx, id) => {
          await mergeWhileWaiting(tx, id)
          return { ...(await tx.customerProfile.findUniqueOrThrow({ where: { id } })), mergedIntoId: null }
        })
        const res = await claim()
        expect(res.status).toBe(409)
        expect(res.body).toEqual(expect.objectContaining({ code: 'PROFILE_EXISTS' }))
        expect(await db.customerProfile.findUniqueOrThrow({ where: { id: deskId } })).toEqual(
          expect.objectContaining({ userAccountId: null, mergedIntoId: null }),
        )
      })
    })
  })

  describe(`[PATCH] ${PROFILE}`, () => {
    it('updates name, phone and language of the profile at this centre only', async () => {
      const header = getAuthHeader('test-customer')
      const res = await api()
        .patch(jih(PROFILE))
        .set(header)
        .send({ firstName: 'Janička', phone: '604 000 111', language: 'en' })
      expect(res.status).toBe(200)
      expect(res.body).toEqual(
        expect.objectContaining({ firstName: 'Janička', lastName: 'Nováková', phone: '+420604000111', language: 'en' }),
      )
      const severMe = await api().get(sever(ME_PATH)).set(header)
      expect(severMe.body.profile).toEqual(expect.objectContaining({ firstName: 'Jana', phone: '+421905123456' }))
      const cleared = await api().patch(jih(PROFILE)).set(header).send({ phone: null })
      expect(cleared.body.phone).toBeNull()
      await seedIdentities(db)
    })

    it('remembers the picker mode for the account (BKG-14), null forgets it', async () => {
      const header = getAuthHeader('test-customer')
      const saved = await api().patch(jih(PROFILE)).set(header).send({ preferredPickMode: 'time_slots' }).expect(200)
      expect(saved.body.preferredPickMode).toBe('time_slots')
      const me = await api().get(jih(ME_PATH)).set(header).expect(200)
      expect(me.body.profile.preferredPickMode).toBe('time_slots')
      const severMe = await api().get(sever(ME_PATH)).set(header).expect(200)
      expect(severMe.body.profile.preferredPickMode).toBeNull()
      const kept = await api().patch(jih(PROFILE)).set(header).send({ language: 'cs' }).expect(200)
      expect(kept.body.preferredPickMode).toBe('time_slots')
      const forgotten = await api().patch(jih(PROFILE)).set(header).send({ preferredPickMode: null }).expect(200)
      expect(forgotten.body.preferredPickMode).toBeNull()
      const wrong = await api().patch(jih(PROFILE)).set(header).send({ preferredPickMode: 'list' }).expect(400)
      expect(wrong.body.details).toEqual([
        'preferredPickMode must be one of the following values: calendar, time_slots',
      ])
    })

    describe('reminders (notifications design §2.6, §4)', () => {
      const profileRow = (centreId: string, id: string) =>
        inCentre(db, centreId, (tx) =>
          tx.customerProfile.findUniqueOrThrow({ where: { id }, select: { reminderEmails: true } }),
        )

      afterEach(async () => {
        await db.customerProfile.updateMany({ data: { reminderEmails: true } })
        await inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.centreSettings.update({ where: { centreId: CENTRE_IDS.jih }, data: { reminderLeadHours: 24 } }),
        )
      })

      it('turns off and on for this centre only; the answer and GET /me carry it, and another customer keeps theirs', async () => {
        const header = getAuthHeader('test-customer')
        const off = await api().patch(jih(PROFILE)).set(header).send({ reminderEmails: false }).expect(200)
        expect(off.body).toEqual(expect.objectContaining({ reminderEmails: false, reminderLeadHours: 24 }))
        const me = await api().get(jih(ME_PATH)).set(header).expect(200)
        expect(me.body.profile.reminderEmails).toBe(false)
        expect((await api().get(sever(ME_PATH)).set(header).expect(200)).body.profile.reminderEmails).toBe(true)
        expect(await profileRow(CENTRE_IDS.sever, SEVER_CUSTOMER_PROFILE)).toEqual({ reminderEmails: true })
        expect(await profileRow(CENTRE_IDS.jih, WALK_IN_PROFILE)).toEqual({ reminderEmails: true })
        const kept = await api().patch(jih(PROFILE)).set(header).send({ language: 'cs' }).expect(200)
        expect(kept.body.reminderEmails).toBe(false)
        const on = await api().patch(jih(PROFILE)).set(header).send({ reminderEmails: true }).expect(200)
        expect(on.body.reminderEmails).toBe(true)
      })

      it('answers the centre’s current lead, 0 when the centre sends none', async () => {
        const header = getAuthHeader('test-customer')
        await inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.centreSettings.update({ where: { centreId: CENTRE_IDS.jih }, data: { reminderLeadHours: 0 } }),
        )
        const me = await api().get(jih(ME_PATH)).set(header).expect(200)
        expect(me.body.profile.reminderLeadHours).toBe(0)
        expect((await api().get(sever(ME_PATH)).set(header).expect(200)).body.profile.reminderLeadHours).toBe(24)
      })

      it('400 on a toggle that is no boolean and on the centre’s lead, which a customer never writes', async () => {
        const header = getAuthHeader('test-customer')
        const wrong = await api().patch(jih(PROFILE)).set(header).send({ reminderEmails: 'no' }).expect(400)
        expect(wrong.body.details).toEqual(['reminderEmails must be a boolean value'])
        const lead = await api().patch(jih(PROFILE)).set(header).send({ reminderLeadHours: 1 }).expect(400)
        expect(lead.body.details).toEqual(['property reminderLeadHours should not exist'])
      })
    })

    it('rejects invalid values and unknown properties', async () => {
      const res = await api()
        .patch(jih(PROFILE))
        .set(getAuthHeader('test-customer'))
        .send({ firstName: '', language: 'de', email: 'x@example.com' })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property email should not exist',
        'firstName must be longer than or equal to 1 characters',
        'language must be one of the following values: cs, en',
      ])
      const phone = await api().patch(jih(PROFILE)).set(getAuthHeader('test-customer')).send({ phone: 'abc' })
      expect(phone.body.code).toBe('INVALID_PHONE')
    })

    it('answers 404 PROFILE_NOT_FOUND without a profile here', async () => {
      const res = await api().patch(sever(PROFILE)).set(getAuthHeader('test-claimer')).send({ language: 'en' })
      expect(res.status).toBe(404)
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'PROFILE_NOT_FOUND',
        message: 'You have no profile at this centre yet.',
      })
    })
  })

  describe(`[PUT] ${MARKETING}`, () => {
    it('appends a marketing record only when the value changes', async () => {
      const header = getAuthHeader('test-customer')
      await api().put(sever(MARKETING)).set(header).send({ granted: true }).expect(204)
      await api().put(sever(MARKETING)).set(header).send({ granted: true }).expect(204)
      await api().put(sever(MARKETING)).set(header).send({ granted: false }).expect(204)
      const marketing = (await consentsOf(SEVER_CUSTOMER_PROFILE)).filter((c) => c.kind === 'marketing')
      expect(marketing).toEqual([
        { kind: 'marketing', granted: true, source: 'account_settings', termsVersion: null },
        { kind: 'marketing', granted: false, source: 'account_settings', termsVersion: null },
      ])
      const me = await api().get(sever(ME_PATH)).set(header)
      expect(me.body.profile.marketingConsent).toBe(false)
    })

    it('validates the body and needs a profile', async () => {
      const invalid = await api().put(sever(MARKETING)).set(getAuthHeader('test-customer')).send({})
      expect(invalid.body.details).toEqual(['granted must be a boolean value'])
      const missing = await api().put(sever(MARKETING)).set(getAuthHeader('test-claimer')).send({ granted: true })
      expect(missing.status).toBe(404)
      expect(missing.body.code).toBe('PROFILE_NOT_FOUND')
    })
  })
})
