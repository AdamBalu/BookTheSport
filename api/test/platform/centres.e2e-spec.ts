import { INestApplication } from '@nestjs/common'
import { OpenAPIObject } from '@nestjs/swagger'
import { TransactionHost } from '@nestjs-cls/transactional'
import { Request } from 'express'
import { ClsService } from 'nestjs-cls'
import request from 'supertest'

import { ActorKind, ImportBatchStatus, StaffRole } from '../../generated/prisma'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { createBffDocument } from '../../src/openapi'
import {
  ADMIN_INVITATION_PATH,
  CENTRES_PATH,
  REACTIVATE_PATH,
  SUMMARY_PATH,
  SUSPEND_PATH,
} from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { SUPPORT_REQUESTS_PATH } from '../../src/platform/support/support-requests.controller'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PUBLIC_PATH, SITE_TAG } from '../../src/site/config'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { PlatformStepStore } from '../../src/tenancy/platform-step.store'
import { createTestApp } from '../create-app'
import { keycloakAdminFake, WEB_AUDIENCE_MAPPER } from '../mocks/keycloak-admin.mock'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { inCentre, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'

const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const SUMMARY = `${CENTRES}/${SUMMARY_PATH}`
const suspendUrl = (id: string) => `${CENTRES}/${id}/${SUSPEND_PATH}`
const reactivateUrl = (id: string) => `${CENTRES}/${id}/${REACTIVATE_PATH}`
const invitationUrl = (id: string) => `${CENTRES}/${id}/${ADMIN_INVITATION_PATH}`
const SITE_PUBLIC = `/${SITE_TAG}/${PUBLIC_PATH}`
/** jih's seeded custom domain. */
const JIH_DOMAIN = 'sportcentrum-jih.test'
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const ZAPAD_SUSPENDED_AT = '2026-10-01T08:00:00.000Z'
/** The fake web client's URIs before any test (test/mocks/keycloak-admin.mock.ts). */
const SEEDED_WEB_URIS = ['http://jih.bookthesport.test/*', 'http://sever.bookthesport.test/*']

const newCentre = (overrides: Record<string, unknown> = {}) => ({
  name: 'Testovací centrum',
  slug: 'testovaci',
  customDomain: null,
  addressStreet: 'Testovací 1',
  addressPostalCode: '602 00',
  addressCity: 'Brno',
  firstAdminEmail: 'Spravce@Testovaci.test',
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  ...overrides,
})

/** A seeded centre as `GET /platform/centres` answers it. */
const seeded = (overrides: Record<string, unknown>) => ({
  customDomain: null,
  status: 'active',
  suspendedAt: null,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  adminStatus: 'none',
  modulesOff: [],
  createdAt: expect.any(String),
  ...overrides,
})

const SEEDED = {
  jih: seeded({
    id: CENTRE_IDS.jih,
    name: 'Sportcentrum Jih',
    slug: 'jih',
    customDomain: 'sportcentrum-jih.test',
    webHost: 'sportcentrum-jih.test',
    adminStatus: 'active',
  }),
  sever: seeded({
    id: CENTRE_IDS.sever,
    name: 'Sportcentrum Sever',
    slug: 'sever',
    webHost: `sever.${TEST_BASE_DOMAIN}`,
    currency: 'EUR',
    defaultLanguage: 'en',
    timezone: 'Europe/Bratislava',
    adminStatus: 'active',
  }),
  skript: seeded({
    id: CENTRE_IDS.skript,
    name: 'Sportcentrum <script>alert(1)</script>',
    slug: 'skript',
    webHost: `skript.${TEST_BASE_DOMAIN}`,
  }),
  zapad: seeded({
    id: CENTRE_IDS.zapad,
    name: 'Sportcentrum Západ',
    slug: 'zapad',
    webHost: `zapad.${TEST_BASE_DOMAIN}`,
    status: 'suspended',
    suspendedAt: ZAPAD_SUSPENDED_AT,
  }),
  vychod: seeded({
    id: CENTRE_IDS.vychod,
    name: 'Bowling Východ',
    slug: 'vychod',
    webHost: `vychod.${TEST_BASE_DOMAIN}`,
  }),
  stena: seeded({
    id: CENTRE_IDS.stena,
    name: 'Boulder Stěna',
    slug: 'stena',
    webHost: `stena.${TEST_BASE_DOMAIN}`,
    modulesOff: ['reservations', 'vouchers', 'credit', 'benefitCards'],
  }),
}

const page = (data: unknown[], total = data.length, pageSize = 100) => ({
  data,
  pageSize,
  pageNumber: 0,
  pageCount: Math.ceil(total / pageSize),
  total,
})

describe('PlatformCentresController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let platformAdminId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
    platformAdminId = await accountIdOf(db, 'test-platform-admin')
  })

  beforeEach(async () => {
    // Back to the seeded statuses (a suspend/reactivate test changes them); created centres stay, slugs differ.
    await seedCentres(db)
    keycloakAdminFake.reset()
    const txHost = app.get(TransactionHost)
    const platformStep = app.get(PlatformStepStore)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive() || platformStep.isActive()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const asPlatform = () => ({ Host: platformHost, ...platformAdminToken() })
  const create = (body: Record<string, unknown>) => api().post(CENTRES).set(asPlatform()).send(body)
  const listed = async (search: string) => {
    const res = await api().get(CENTRES).query({ search }).set(asPlatform())
    expect(res.status).toBe(200)
    return res.body.data as Record<string, unknown>[]
  }
  /** No database transaction of either client was open during a Keycloak call (design §3). */
  const expectNoTransactionDuringKeycloakCalls = () => {
    expect(keycloakAdminFake.calls.length).toBeGreaterThan(0)
    expect(keycloakAdminFake.calls.filter((call) => call.txActive !== false)).toEqual([])
  }

  describe(`[GET] ${CENTRES}`, () => {
    it('lists the six seeded centres, zapad suspended, with an admin aggregate and no person', async () => {
      const res = await api().get(CENTRES).set(asPlatform())
      expect(res.status).toBe(200)
      expect(res.body).toEqual(
        page([SEEDED.stena, SEEDED.vychod, SEEDED.skript, SEEDED.jih, SEEDED.sever, SEEDED.zapad]),
      )
    })

    it('filters by status', async () => {
      const suspended = await api().get(CENTRES).query({ status: 'suspended' }).set(asPlatform())
      expect(suspended.body).toEqual(page([SEEDED.zapad]))
      const active = await api().get(CENTRES).query({ status: 'active' }).set(asPlatform())
      expect(active.body).toEqual(page([SEEDED.stena, SEEDED.vychod, SEEDED.skript, SEEDED.jih, SEEDED.sever]))
    })

    it('searches the name, slug and custom domain, case-insensitively; a blank search is no filter', async () => {
      expect(await listed('ZÁPAD')).toEqual([SEEDED.zapad])
      expect(await listed('seve')).toEqual([SEEDED.sever])
      expect(await listed('JIH.TEST')).toEqual([SEEDED.jih])
      expect(await listed('   ')).toHaveLength(6)
    })

    it('pages', async () => {
      const res = await api().get(CENTRES).query({ pageSize: 2, pageNumber: 1 }).set(asPlatform())
      expect(res.body).toEqual({
        data: [SEEDED.skript, SEEDED.jih],
        pageSize: 2,
        pageNumber: 1,
        pageCount: 3,
        total: 6,
      })
    })

    it('rejects an unknown status and unknown query parameters', async () => {
      const res = await api().get(CENTRES).query({ status: 'deleted', centreId: CENTRE_IDS.jih }).set(asPlatform())
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual([
        'property centreId should not exist',
        'status must be one of the following values: active, suspended, prelive',
      ])
    })
  })

  describe(`[GET] ${SUMMARY}`, () => {
    it('counts the seeded centres by status', async () => {
      const res = await api().get(SUMMARY).set(asPlatform())
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ active: 5, suspended: 1, prelive: 0 })
    })

    it('counts a prelive centre apart', async () => {
      await db.centre.update({ where: { id: CENTRE_IDS.sever }, data: { status: 'prelive' } })
      const res = await api().get(SUMMARY).set(asPlatform())
      expect(res.body).toEqual({ active: 4, suspended: 1, prelive: 1 })
    })
  })

  describe(`[POST] ${CENTRES}`, () => {
    it('creates the centre with the base look, registers its host and invites the first admin (201 invited)', async () => {
      const res = await create(newCentre())
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Testovací centrum',
        slug: 'testovaci',
        customDomain: null,
        webHost: `testovaci.${TEST_BASE_DOMAIN}`,
        status: 'active',
        suspendedAt: null,
        currency: 'CZK',
        defaultLanguage: 'cs',
        timezone: 'Europe/Prague',
        adminStatus: 'invited',
        modulesOff: [],
        createdAt: expect.any(String),
      })
      const centreId = res.body.id as string

      // Only the web client is written (one PUT), every other field as read, URIs only added (design §4, §12).
      expect(keycloakAdminFake.clientWrites).toEqual([
        {
          id: 'client-uuid-web',
          body: {
            id: 'client-uuid-web',
            clientId: 'test-web',
            publicClient: true,
            redirectUris: [...SEEDED_WEB_URIS, 'http://testovaci.bookthesport.test/*'],
            webOrigins: ['+'],
            attributes: {
              'post.logout.redirect.uris': [...SEEDED_WEB_URIS, 'http://testovaci.bookthesport.test/*'].join('##'),
              'pkce.code.challenge.method': 'S256',
            },
            protocolMappers: [WEB_AUDIENCE_MAPPER],
            defaultClientScopes: ['web-origins', 'profile', 'roles', 'email'],
          },
        },
      ])
      expect(keycloakAdminFake.clients['client-uuid-mobile']?.redirectUris).toEqual(['bookthesport://*'])
      // The redirect URIs are in place before the invitation that links to them.
      const operations = keycloakAdminFake.calls.map((call) => call.operation)
      expect(operations.lastIndexOf('GET /clients/:id')).toBeLessThan(operations.indexOf('GET /users'))
      expectNoTransactionDuringKeycloakCalls()

      const user = keycloakAdminFake.findByEmail('spravce@testovaci.test')
      expect(user).toEqual(
        expect.objectContaining({ email: 'spravce@testovaci.test', realmRoles: ['staff'], enabled: true }),
      )
      // Nobody named the first admin: Keycloak asks on first sign-in.
      expect(user?.firstName).toBeUndefined()
      expect(user?.lastName).toBeUndefined()
      expect(keycloakAdminFake.setupEmails).toEqual([
        {
          userId: user?.id,
          actions: ['UPDATE_PASSWORD', 'CONFIGURE_TOTP', 'VERIFY_EMAIL'],
          clientId: 'test-web',
          redirectUri: 'http://testovaci.bookthesport.test/',
          lifespan: String(72 * 3_600),
        },
      ])

      const centre = await db.centre.findUniqueOrThrow({ where: { id: centreId }, include: { site: true } })
      expect(centre).toEqual(
        expect.objectContaining({ updatedBy: platformAdminId, status: 'active', suspendedAt: null }),
      )
      expect(centre.site).toEqual(
        expect.objectContaining({
          accentColor: '#0F7C6E',
          secondaryColor: '#0B5E54',
          fontPairKey: 'manrope',
          addressStreet: 'Testovací 1',
          addressPostalCode: '602 00',
          addressCity: 'Brno',
          termsVersion: 1,
          updatedBy: platformAdminId,
        }),
      )
      const members = await db.staffMember.findMany({ where: { centreId }, include: { userAccount: true } })
      expect(members).toEqual([
        expect.objectContaining({
          role: StaffRole.centre_admin,
          canRefund: true,
          canExport: true,
          activatedAt: null,
          deactivatedAt: null,
          invitationSentAt: expect.any(Date),
          updatedBy: platformAdminId,
          userAccount: expect.objectContaining({ email: 'spravce@testovaci.test', firstName: null, lastName: null }),
        }),
      ])
      const audit = await db.auditLogEntry.findMany({ where: { entityType: 'Centre', entityId: centreId } })
      expect(audit).toEqual([
        expect.objectContaining({
          centreId: null,
          actorAccountId: platformAdminId,
          actorKind: ActorKind.platform_admin,
          oldValues: null,
          newValues: {
            name: 'Testovací centrum',
            slug: 'testovaci',
            customDomain: null,
            status: 'active',
            suspendedAt: null,
            currency: 'CZK',
            defaultLanguage: 'cs',
            timezone: 'Europe/Prague',
          },
        }),
      ])

      expect(await listed('testovaci')).toEqual([res.body])
      const all = await api().get(CENTRES).set(asPlatform())
      expect(all.body.total).toBe(7)
    })

    it('creates the three default number series with the centre, in the centre’s current year (payments design §2.10)', async () => {
      const res = await create(newCentre({ slug: 'rady', firstAdminEmail: 'rady@example.com' }))
      expect(res.status).toBe(201)
      const centreId = res.body.id as string
      const series = await inCentre(db, centreId, (tx) =>
        tx.numberSeries.findMany({
          where: { centreId },
          orderBy: { kind: 'asc' },
          select: { kind: true, pattern: true, year: true, startNumber: true, nextNumber: true },
        }),
      )
      const year = Number(
        new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Europe/Prague' }).format(new Date()),
      )
      const row = { year, startNumber: 1, nextNumber: 1 }
      expect(series).toEqual([
        { ...row, kind: 'receipt', pattern: 'D{YYYY}-{NNNNN}' },
        { ...row, kind: 'invoice', pattern: 'F{YYYY}-{NNNN}' },
        { ...row, kind: 'credit_note', pattern: 'O{YYYY}-{NNNN}' },
      ])
    })

    it('creates the default customer group with the centre, named by its default language (pricing design §3)', async () => {
      const cs = await create(newCentre({ slug: 'skupina-cs', firstAdminEmail: 'skupina-cs@example.com' }))
      const en = await create(
        newCentre({ slug: 'skupina-en', firstAdminEmail: 'skupina-en@example.com', defaultLanguage: 'en' }),
      )
      expect([cs.status, en.status]).toEqual([201, 201])
      const groups = await db.customerGroup.findMany({
        where: { centreId: { in: [cs.body.id as string, en.body.id as string] } },
        orderBy: { name: 'asc' },
        select: {
          centreId: true,
          name: true,
          sortOrder: true,
          joinRule: true,
          validityKind: true,
          archivedAt: true,
          updatedBy: true,
        },
      })
      const group = (centreId: unknown, name: string) => ({
        centreId,
        name,
        sortOrder: 0,
        joinRule: 'automatic',
        validityKind: 'permanent',
        archivedAt: null,
        updatedBy: platformAdminId,
      })
      expect(groups).toEqual([group(en.body.id, 'Everyone'), group(cs.body.id, 'Všichni')])
      // Created with the centre, not audited apart from it: one entry per centre.
      const audit = await db.auditLogEntry.count({ where: { entityId: { in: [cs.body.id, en.body.id] } } })
      expect(audit).toBe(2)
    })

    it('creates the default booking rules with the centre: settings and one current policy (customer-booking §3)', async () => {
      const res = await create(newCentre({ slug: 'pravidla', firstAdminEmail: 'pravidla@example.com' }))
      expect(res.status).toBe(201)
      const centreId = res.body.id as string
      const settings = await db.centreSettings.findMany({
        where: { centreId },
        select: {
          holdMinutes: true,
          lateCancelLimitCount: true,
          lateCancelPeriodDays: true,
          lateCancelDepositMinor: true,
          updatedBy: true,
        },
      })
      expect(settings).toEqual([
        {
          holdMinutes: 15,
          lateCancelLimitCount: 0,
          lateCancelPeriodDays: 90,
          lateCancelDepositMinor: 0,
          updatedBy: platformAdminId,
        },
      ])
      const policies = await db.cancellationPolicy.findMany({
        where: { centreId },
        select: {
          supersedesId: true,
          refundTarget: true,
          archivedAt: true,
          updatedBy: true,
          tiers: { select: { beforeStart: true, beforeStartUnit: true, feeKind: true, feeValue: true, noShow: true } },
        },
      })
      expect(policies).toEqual([
        {
          supersedesId: null,
          refundTarget: 'credit',
          archivedAt: null,
          updatedBy: platformAdminId,
          tiers: [{ beforeStart: null, beforeStartUnit: null, feeKind: 'percent', feeValue: 0, noShow: true }],
        },
      ])
      // Benefit-cards design §3.2: a new centre and a migrated one match, one disabled MultiSport row and no coverage.
      const providers = await db.benefitProvider.findMany({
        where: { centreId },
        select: { name: true, mark: true, enabled: true, updatedBy: true, coverage: { select: { id: true } } },
      })
      expect(providers).toEqual([
        { name: 'MultiSport', mark: 'MS', enabled: false, updatedBy: platformAdminId, coverage: [] },
      ])
    })

    it('registers the custom domain too (lower-cased) and links the invitation there', async () => {
      const res = await create(
        newCentre({ slug: 'hala', customDomain: ' Rezervace.Halanakopci.CZ ', firstAdminEmail: 'hala@example.com' }),
      )
      expect(res.status).toBe(201)
      expect(res.body).toEqual(
        expect.objectContaining({
          customDomain: 'rezervace.halanakopci.cz',
          webHost: 'rezervace.halanakopci.cz',
          adminStatus: 'invited',
        }),
      )
      expect(keycloakAdminFake.clientWrites.map((write) => write.body.redirectUris)).toEqual([
        [...SEEDED_WEB_URIS, 'http://hala.bookthesport.test/*', 'http://rezervace.halanakopci.cz/*'],
      ])
      expect(keycloakAdminFake.setupEmails.map((email) => email.redirectUri)).toEqual([
        'http://rezervace.halanakopci.cz/',
      ])
    })

    it('does not write the client when every URI is already registered', async () => {
      const web = keycloakAdminFake.clients['client-uuid-web']
      if (web) {
        web.redirectUris.push('http://dvojka.bookthesport.test/*')
        web.attributes['post.logout.redirect.uris'] = [...SEEDED_WEB_URIS, 'http://dvojka.bookthesport.test/*'].join(
          '##',
        )
      }
      const res = await create(newCentre({ slug: 'dvojka', firstAdminEmail: 'dvojka@example.com' }))
      expect(res.status).toBe(201)
      expect(res.body.adminStatus).toBe('invited')
      expect(keycloakAdminFake.clientWrites).toEqual([])
    })

    it('writes the client again when another replica overwrote our PUT (T3a review)', async () => {
      keycloakAdminFake.lostClientWrites = 1
      const res = await create(newCentre({ slug: 'replika', firstAdminEmail: 'replika@example.com' }))
      expect(res.status).toBe(201)
      expect(res.body.adminStatus).toBe('invited')
      const ours = 'http://replika.bookthesport.test/*'
      const other = 'http://replica-1.bookthesport.test/*'
      // The re-read after the first PUT found our URI gone (the other replica's write landed on top): merged, written again.
      expect(keycloakAdminFake.clientWrites.map((write) => write.body.redirectUris)).toEqual([
        [...SEEDED_WEB_URIS, ours],
        [...SEEDED_WEB_URIS, other, ours],
      ])
      const web = keycloakAdminFake.clients['client-uuid-web']
      expect(web?.redirectUris).toEqual([...SEEDED_WEB_URIS, other, ours])
      expect(web?.attributes['post.logout.redirect.uris']).toBe([...SEEDED_WEB_URIS, other, ours].join('##'))
      expect(web?.protocolMappers).toEqual([WEB_AUDIENCE_MAPPER])
    })

    it('gives up after three lost writes: 201 none, and admin-invitation answers 503', async () => {
      keycloakAdminFake.lostClientWrites = 3
      const res = await create(newCentre({ slug: 'ztraceno', firstAdminEmail: 'ztraceno@example.com' }))
      expect(res.status).toBe(201)
      expect(res.body.adminStatus).toBe('none')
      expect(keycloakAdminFake.clientWrites).toHaveLength(3)
      expect(keycloakAdminFake.setupEmails).toEqual([])

      keycloakAdminFake.lostClientWrites = 3
      const invite = await api()
        .post(invitationUrl(res.body.id as string))
        .set(asPlatform())
        .send({ email: 'ztraceno@example.com' })
      expect(invite.status).toBe(503)
      expect(invite.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      expect(keycloakAdminFake.clientWrites).toHaveLength(6)
    })

    describe('Review Focus 4: a failed Keycloak or mail step', () => {
      it('answers 201 none when the client PUT fails; a later admin-invitation invites', async () => {
        keycloakAdminFake.failClientUpdate = true
        const res = await create(newCentre({ slug: 'rf-put', firstAdminEmail: 'rf-put@example.com' }))
        expect(res.status).toBe(201)
        expect(res.body.adminStatus).toBe('none')
        expect(keycloakAdminFake.setupEmails).toEqual([])
        expect(await db.staffMember.count({ where: { centreId: res.body.id as string } })).toBe(0)

        keycloakAdminFake.failClientUpdate = false
        const invite = await api()
          .post(invitationUrl(res.body.id as string))
          .set(asPlatform())
          .send({ email: 'rf-put@example.com' })
        expect(invite.status).toBe(204)
        expect(keycloakAdminFake.setupEmails.map((email) => email.redirectUri)).toEqual([
          'http://rf-put.bookthesport.test/',
        ])
        expect(await listed('rf-put')).toEqual([expect.objectContaining({ adminStatus: 'invited' })])
      })

      it('answers 201 none when the setup e-mail fails; a later admin-invitation resends to the same member', async () => {
        keycloakAdminFake.failSetupEmail = true
        const res = await create(newCentre({ slug: 'rf-mail', firstAdminEmail: 'rf-mail@example.com' }))
        expect(res.status).toBe(201)
        expect(res.body.adminStatus).toBe('none')
        const centreId = res.body.id as string
        const [pending] = await db.staffMember.findMany({ where: { centreId } })
        expect(pending?.invitationSentAt).toBeNull()

        keycloakAdminFake.failSetupEmail = false
        // The reconciler may have revoked `staff` meanwhile (ADR-0035 draft): the resend grants it again.
        const user = keycloakAdminFake.findByEmail('rf-mail@example.com')
        if (user) user.realmRoles = []
        const invite = await api()
          .post(invitationUrl(centreId))
          .set(asPlatform())
          .send({ email: 'RF-Mail@Example.com' })
        expect(invite.status).toBe(204)
        expect(user?.realmRoles).toEqual(['staff'])
        const members = await db.staffMember.findMany({ where: { centreId } })
        expect(members).toEqual([expect.objectContaining({ id: pending?.id, invitationSentAt: expect.any(Date) })])
        expect(await listed('rf-mail')).toEqual([expect.objectContaining({ adminStatus: 'invited' })])
      })

      it('answers 201 none when Keycloak is down', async () => {
        keycloakAdminFake.down = true
        const res = await create(newCentre({ slug: 'rf-down', firstAdminEmail: 'rf-down@example.com' }))
        expect(res.status).toBe(201)
        expect(res.body.adminStatus).toBe('none')
      })
    })

    describe('Review Focus 5: a custom domain that is the platform host or under a base domain', () => {
      it.each([
        ['the platform host in upper case', platformHost.toUpperCase()],
        ['under the platform host', `x.${platformHost}`],
        ['a base domain', TEST_BASE_DOMAIN.toUpperCase()],
        ['under a base domain', `x.jih.${TEST_BASE_DOMAIN}`],
        ['a centre host under a base domain', `Sever.${TEST_BASE_DOMAIN}`],
        // ISSUER in test/config/.env.test (T3a review: Keycloak's hosts are not centre domains either).
        ['the OIDC issuer host', 'LOGIN.bookthesport-idp.test'],
        ['under the OIDC issuer host', 'x.login.bookthesport-idp.test'],
      ])('answers 400 CENTRE_DOMAIN_NOT_ALLOWED for %s', async (_case, customDomain) => {
        const res = await create(newCentre({ slug: 'rf5', customDomain }))
        expect(res.status).toBe(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'CENTRE_DOMAIN_NOT_ALLOWED',
          message: 'This domain cannot be a custom domain of a centre.',
        })
        expect(await db.centre.count({ where: { slug: 'rf5' } })).toBe(0)
        expect(keycloakAdminFake.calls).toEqual([])
      })
    })

    describe('validation (design §12)', () => {
      it('rejects an empty body', async () => {
        const res = await create({})
        expect(res.status).toBe(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details: [
            'name must be longer than or equal to 1 characters',
            'name must be a string',
            'slug must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/ regular expression',
            'slug must be a string',
            'customDomain must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/ regular expression',
            'customDomain must be shorter than or equal to 253 characters',
            'customDomain must be a string',
            'addressStreet must be longer than or equal to 1 characters',
            'addressStreet must be a string',
            'addressPostalCode must be longer than or equal to 1 characters',
            'addressPostalCode must be a string',
            'addressCity must be longer than or equal to 1 characters',
            'addressCity must be a string',
            'firstAdminEmail must be shorter than or equal to 254 characters',
            'firstAdminEmail must be an email',
            'currency must be one of the following values: CZK, EUR',
            'defaultLanguage must be one of the following values: cs, en',
            'timezone must be a supported IANA time zone.',
            'timezone must be a string',
          ],
        })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('rejects mass assignment (status, id) and the whitelist holds', async () => {
        const res = await create(newCentre({ slug: 'mass', status: 'suspended', id: CENTRE_IDS.jih }))
        expect(res.status).toBe(400)
        expect(res.body.details).toEqual(['property status should not exist', 'property id should not exist'])
      })

      it.each([
        [
          'an upper-case slug',
          { slug: 'Testovaci' },
          ['slug must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/ regular expression'],
        ],
        [
          'a slug with a leading hyphen',
          { slug: '-jih' },
          ['slug must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/ regular expression'],
        ],
        ['an unknown timezone', { timezone: 'Europe/Atlantis' }, ['timezone must be a supported IANA time zone.']],
        ['USD', { currency: 'USD' }, ['currency must be one of the following values: CZK, EUR']],
        ['a blank name', { name: ' \n ' }, ['name must be longer than or equal to 1 characters']],
        [
          'a null address',
          { addressCity: null },
          ['addressCity must be longer than or equal to 1 characters', 'addressCity must be a string'],
        ],
        [
          'a control character',
          { addressStreet: 'Ulice\u0000 1' },
          ['addressStreet must not contain control characters.'],
        ],
        [
          'a single-label domain',
          { customDomain: 'localhost' },
          [
            'customDomain must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/ regular expression',
          ],
        ],
        [
          'a domain with an empty label',
          { customDomain: 'a..cz' },
          [
            'customDomain must match /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/ regular expression',
          ],
        ],
        [
          'an e-mail that would inject recipients',
          { firstAdminEmail: 'x?bcc=someone@evil.cz' },
          ['firstAdminEmail may use only letters, digits, dots, hyphens, underscores and plus signs before the @.'],
        ],
      ])('rejects %s with 400 VALIDATION_FAILED', async (_case, overrides, details) => {
        const res = await create(newCentre({ slug: 'invalid', ...overrides }))
        expect(res.status).toBe(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'The request is invalid.',
          details,
        })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it.each(['platform', 'www', 'api', 'admin', 'app', 'auth', 'id', 'mail', 'static'])(
        'answers 400 CENTRE_SLUG_RESERVED for %s',
        async (slug) => {
          const res = await create(newCentre({ slug }))
          expect(res.status).toBe(400)
          expect(res.body).toEqual({
            statusCode: 400,
            code: 'CENTRE_SLUG_RESERVED',
            message: 'This slug is reserved for the platform.',
          })
        },
      )
    })

    describe('duplicates', () => {
      it('answers 409 CENTRE_SLUG_TAKEN for a taken slug, before any Keycloak call', async () => {
        const res = await create(newCentre({ slug: 'jih' }))
        expect(res.status).toBe(409)
        expect(res.body).toEqual({ statusCode: 409, code: 'CENTRE_SLUG_TAKEN', message: 'This slug is already taken.' })
        expect(keycloakAdminFake.calls).toEqual([])
      })

      it('answers 409 CENTRE_DOMAIN_TAKEN for a taken custom domain (any case)', async () => {
        const res = await create(newCentre({ slug: 'jih-dva', customDomain: 'SPORTCENTRUM-JIH.test' }))
        expect(res.status).toBe(409)
        expect(res.body).toEqual({
          statusCode: 409,
          code: 'CENTRE_DOMAIN_TAKEN',
          message: 'This domain is already used by another centre.',
        })
        expect(await db.centre.count({ where: { slug: 'jih-dva' } })).toBe(0)
      })
    })
  })

  describe(`[POST] ${CENTRES}/{centreId}/${SUSPEND_PATH} and /${REACTIVATE_PATH}`, () => {
    const auditOf = (centreId: string) =>
      db.auditLogEntry.findMany({ where: { entityType: 'Centre', entityId: centreId }, orderBy: { id: 'asc' } })

    it('suspends an active centre, then reactivates it, each audited once with the platform admin', async () => {
      const before = await auditOf(CENTRE_IDS.sever)
      const summaryBefore = await api().get(SUMMARY).set(asPlatform())
      const suspended = await api().post(suspendUrl(CENTRE_IDS.sever)).set(asPlatform())
      expect(suspended.status).toBe(200)
      expect(suspended.body).toEqual({ ...SEEDED.sever, status: 'suspended', suspendedAt: expect.any(String) })
      const row = await db.centre.findUniqueOrThrow({ where: { id: CENTRE_IDS.sever } })
      expect(row).toEqual(expect.objectContaining({ status: 'suspended', updatedBy: platformAdminId }))
      expect(row.suspendedAt?.toISOString()).toBe(suspended.body.suspendedAt)

      // Idempotent: the same answer, no second entry, the instant kept.
      const again = await api().post(suspendUrl(CENTRE_IDS.sever)).set(asPlatform())
      expect(again.status).toBe(200)
      expect(again.body).toEqual(suspended.body)

      const reactivated = await api().post(reactivateUrl(CENTRE_IDS.sever)).set(asPlatform())
      expect(reactivated.status).toBe(200)
      expect(reactivated.body).toEqual(SEEDED.sever)
      const twice = await api().post(reactivateUrl(CENTRE_IDS.sever)).set(asPlatform())
      expect(twice.body).toEqual(SEEDED.sever)

      const entries = (await auditOf(CENTRE_IDS.sever)).slice(before.length)
      expect(entries).toEqual([
        expect.objectContaining({
          centreId: null,
          actorAccountId: platformAdminId,
          actorKind: ActorKind.platform_admin,
          oldValues: { status: 'active', suspendedAt: null },
          newValues: { status: 'suspended', suspendedAt: suspended.body.suspendedAt },
        }),
        expect.objectContaining({
          oldValues: { status: 'suspended', suspendedAt: suspended.body.suspendedAt },
          newValues: { status: 'active', suspendedAt: null },
        }),
      ])
      const summary = await api().get(SUMMARY).set(asPlatform())
      expect(summary.body).toEqual(summaryBefore.body)
    })

    it("flips the centre's hosts to 503 and back on the next request (both resolver keys, after the commit)", async () => {
      const hosts = [JIH_DOMAIN, `jih.${TEST_BASE_DOMAIN}`]
      const statusesOn = () => Promise.all(hosts.map((host) => api().get(SITE_PUBLIC).set('Host', host)))
      // Warm the resolver cache for both keys.
      expect((await statusesOn()).map((res) => res.status)).toEqual([200, 200])
      await api().post(suspendUrl(CENTRE_IDS.jih)).set(asPlatform()).expect(200)
      const suspended = await statusesOn()
      expect(suspended.map((res) => [res.status, res.body.code])).toEqual([
        [503, 'CENTRE_SUSPENDED'],
        [503, 'CENTRE_SUSPENDED'],
      ])
      await api().post(reactivateUrl(CENTRE_IDS.jih)).set(asPlatform()).expect(200)
      expect((await statusesOn()).map((res) => res.status)).toEqual([200, 200])
    })

    it('never caches a lookup that was in flight when its key was invalidated (T3b review)', async () => {
      const resolver = app.get(CentreResolver)
      const zapad = { slug: 'zapad', customDomain: null }
      const req = { hostname: `zapad.${TEST_BASE_DOMAIN}` } as Request
      const resolve = () => app.get(ClsService).run(() => resolver.resolve(req))
      resolver.invalidateCentre(zapad)
      // The lookup reads `suspended`; the centre is reactivated and invalidated before the read lands.
      const inFlight = resolve()
      resolver.invalidateCentre(zapad)
      await db.centre.update({ where: { id: CENTRE_IDS.zapad }, data: { status: 'active', suspendedAt: null } })
      expect((await inFlight)?.status).toBe('suspended')
      expect((await resolve())?.status).toBe('active')
      resolver.invalidateCentre(zapad)
    })

    it('answers the suspended seed centre as it is, without an audit entry', async () => {
      const before = await auditOf(CENTRE_IDS.zapad)
      const res = await api().post(suspendUrl(CENTRE_IDS.zapad)).set(asPlatform())
      expect(res.status).toBe(200)
      expect(res.body).toEqual(SEEDED.zapad)
      expect(await auditOf(CENTRE_IDS.zapad)).toEqual(before)
    })

    it('audits concurrent suspends and reactivates as a chain: each old value is the previous new value (T3a review)', async () => {
      // Not lock coverage: PGlite has one session, so these calls run one after another anyway. The row lock is shown
      // on real PostgreSQL (T6 real-runtime run); this pins the audit invariant only.
      const before = await auditOf(CENTRE_IDS.skript)
      const calls = [suspendUrl, reactivateUrl, suspendUrl, reactivateUrl].map((url) =>
        api().post(url(CENTRE_IDS.skript)).set(asPlatform()),
      )
      expect((await Promise.all(calls)).map((res) => res.status)).toEqual([200, 200, 200, 200])
      const entries = (await auditOf(CENTRE_IDS.skript)).slice(before.length)
      expect(entries.length).toBeGreaterThan(0)
      let previous: unknown = { status: 'active', suspendedAt: null }
      for (const entry of entries) {
        expect(entry.oldValues).toEqual(previous)
        previous = entry.newValues
      }
    })

    it('suspends two concurrent calls once', async () => {
      const before = await auditOf(CENTRE_IDS.skript)
      const responses = await Promise.all([
        api().post(suspendUrl(CENTRE_IDS.skript)).set(asPlatform()),
        api().post(suspendUrl(CENTRE_IDS.skript)).set(asPlatform()),
      ])
      expect(responses.map((res) => res.status)).toEqual([200, 200])
      expect((await auditOf(CENTRE_IDS.skript)).length - before.length).toBe(1)
    })

    it('answers 404 for an unknown centre and 400 for a malformed id', async () => {
      const unknown = await api().post(suspendUrl(UNKNOWN_ID)).set(asPlatform())
      expect(unknown.status).toBe(404)
      expect(unknown.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' })
      const malformed = await api().post(reactivateUrl('jih')).set(asPlatform())
      expect(malformed.status).toBe(400)
    })
  })

  describe('the import gate (data migration plan P11)', () => {
    const SEVER = CENTRE_IDS.sever
    const IMPORT_IN_PROGRESS = {
      statusCode: 409,
      code: 'IMPORT_IN_PROGRESS',
      message: 'An import is in progress: this centre opens through the import tool.',
    }
    const batch = (status: ImportBatchStatus, fields: { verifiedAt?: Date; wentLiveAt?: Date } = {}) =>
      inCentre(db, SEVER, async (tx) => {
        const source = await tx.importSource.create({ data: { centreId: SEVER, system: 'csv', label: status } })
        const grant = await tx.supportGrant.create({ data: { centreId: SEVER, reason: 'import gate spec' } })
        await tx.importBatch.create({
          data: {
            centreId: SEVER,
            sourceId: source.id,
            supportGrantId: grant.id,
            cutoverAt: new Date(),
            status,
            ...fields,
          },
        })
      })
    const suspended = () =>
      db.centre.update({ where: { id: SEVER }, data: { status: 'suspended', suspendedAt: new Date() } })
    const statusOf = async () =>
      (await db.centre.findUniqueOrThrow({ where: { id: SEVER }, select: { status: true } })).status
    const auditOf = (centreId: string) =>
      db.auditLogEntry.findMany({ where: { entityType: 'Centre', entityId: centreId } })

    afterEach(async () => {
      await inCentre(db, SEVER, async (tx) => {
        await tx.importBatch.deleteMany({ where: { centreId: SEVER } })
        await tx.importSource.deleteMany({ where: { centreId: SEVER } })
        await tx.supportGrant.deleteMany({ where: { centreId: SEVER } })
      })
    })

    it.each([
      ['committing', ImportBatchStatus.committing, {}],
      ['committed, not verified', ImportBatchStatus.committed, {}],
      ['committed and verified', ImportBatchStatus.committed, { verifiedAt: new Date() }],
      ['failed', ImportBatchStatus.failed, {}],
    ])('refuses reactivate while a batch holds: %s', async (_name, status, fields) => {
      await batch(status, fields)
      await suspended()
      const res = await api().post(reactivateUrl(SEVER)).set(asPlatform())
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 409, body: IMPORT_IN_PROGRESS })
      expect(await statusOf()).toBe('suspended')
    })

    it.each([ImportBatchStatus.staged, ImportBatchStatus.dry_run_reported, ImportBatchStatus.reverted])(
      'a never-written batch holds nothing: %s',
      async (status) => {
        await batch(status)
        await suspended()
        await api().post(reactivateUrl(SEVER)).set(asPlatform()).expect(200)
        expect(await statusOf()).toBe('active')
      },
    )

    it('a batch through golive holds nothing', async () => {
      await batch(ImportBatchStatus.committed, { verifiedAt: new Date(), wentLiveAt: new Date() })
      await suspended()
      await api().post(reactivateUrl(SEVER)).set(asPlatform()).expect(200)
      expect(await statusOf()).toBe('active')
    })

    it('another centre\u2019s batch holds nothing here', async () => {
      await inCentre(db, CENTRE_IDS.jih, async (tx) => {
        const source = await tx.importSource.create({
          data: { centreId: CENTRE_IDS.jih, system: 'csv', label: 'jih holds' },
        })
        const grant = await tx.supportGrant.create({ data: { centreId: CENTRE_IDS.jih, reason: 'import gate spec' } })
        await tx.importBatch.create({
          data: {
            centreId: CENTRE_IDS.jih,
            sourceId: source.id,
            supportGrantId: grant.id,
            cutoverAt: new Date(),
            status: ImportBatchStatus.committed,
          },
        })
      })
      try {
        await suspended()
        await api().post(reactivateUrl(SEVER)).set(asPlatform()).expect(200)
      } finally {
        await inCentre(db, CENTRE_IDS.jih, async (tx) => {
          await tx.importBatch.deleteMany({ where: { centreId: CENTRE_IDS.jih } })
          await tx.importSource.deleteMany({ where: { centreId: CENTRE_IDS.jih } })
          await tx.supportGrant.deleteMany({ where: { centreId: CENTRE_IDS.jih } })
        })
      }
    })

    it('refuses reactivate of a prelive centre, with no batch at all, and writes nothing', async () => {
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
      const before = (await auditOf(SEVER)).length
      const res = await api().post(reactivateUrl(SEVER)).set(asPlatform())
      expect({ status: res.status, body: res.body as unknown }).toEqual({ status: 409, body: IMPORT_IN_PROGRESS })
      expect(await statusOf()).toBe('prelive')
      expect((await auditOf(SEVER)).length).toBe(before)
    })

    it('suspends a prelive centre', async () => {
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
      const res = await api().post(suspendUrl(SEVER)).set(asPlatform())
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ status: 'suspended', suspendedAt: expect.any(String) }))
    })

    it('no route sets prelive: the create body refuses a status, and the list only reads it', async () => {
      const created = await create(newCentre({ slug: 'neprelive', status: 'prelive' }))
      expect(created.status).toBe(400)
      expect(created.body.details).toEqual(['property status should not exist'])

      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
      const listed = await api().get(CENTRES).query({ status: 'prelive' }).set(asPlatform())
      expect(listed.status).toBe(200)
      expect(listed.body.data).toEqual([expect.objectContaining({ id: SEVER, status: 'prelive' })])
    })

    it('a support request is allowed in prelive, and still refused when suspended', async () => {
      const support = () =>
        api()
          .post(`${CENTRES}/${SEVER}/${SUPPORT_REQUESTS_PATH}`)
          .set(asPlatform())
          .send({ reason: 'Kontrola importovaných dat' })
      await db.centre.update({ where: { id: SEVER }, data: { status: 'prelive' } })
      await support().expect(201)
      await suspended()
      const refused = await support()
      expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 409, code: 'CENTRE_SUSPENDED' })
    })
  })

  describe(`[POST] ${CENTRES}/{centreId}/${ADMIN_INVITATION_PATH}`, () => {
    it('answers 409 CENTRE_HAS_ADMIN while an active admin has signed in with 2FA', async () => {
      const res = await api().post(invitationUrl(CENTRE_IDS.jih)).set(asPlatform()).send({ email: 'novy@example.com' })
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CENTRE_HAS_ADMIN',
        message: 'This centre already has an active centre admin.',
      })
      expect(keycloakAdminFake.calls).toEqual([])
    })

    it('invites an admin to a centre that has none (registering its hosts first)', async () => {
      const res = await api()
        .post(invitationUrl(CENTRE_IDS.skript))
        .set(asPlatform())
        .send({ email: 'skript-admin@example.com' })
      expect(res.status).toBe(204)
      expect(keycloakAdminFake.clientWrites.map((write) => write.body.redirectUris)).toEqual([
        [...SEEDED_WEB_URIS, 'http://skript.bookthesport.test/*'],
      ])
      expect(keycloakAdminFake.setupEmails.map((email) => email.redirectUri)).toEqual([
        'http://skript.bookthesport.test/',
      ])
      expect(await listed('skript')).toEqual([{ ...SEEDED.skript, adminStatus: 'invited' }])
      expectNoTransactionDuringKeycloakCalls()
      await db.staffMember.deleteMany({ where: { centreId: CENTRE_IDS.skript } })
    })

    it('answers 503 when the setup e-mail fails, and 404 for an unknown centre', async () => {
      keycloakAdminFake.failSetupEmail = true
      const failed = await api()
        .post(invitationUrl(CENTRE_IDS.skript))
        .set(asPlatform())
        .send({ email: 'skript-mail@example.com' })
      expect(failed.status).toBe(503)
      expect(failed.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
      await db.staffMember.deleteMany({ where: { centreId: CENTRE_IDS.skript } })
      const unknown = await api().post(invitationUrl(UNKNOWN_ID)).set(asPlatform()).send({ email: 'x@example.com' })
      expect(unknown.status).toBe(404)
    })

    it('rejects an empty body and unknown properties', async () => {
      const res = await api()
        .post(invitationUrl(CENTRE_IDS.skript))
        .set(asPlatform())
        .send({ email: 'x@example.com', role: 'centre_admin' })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual(['property role should not exist'])
      const empty = await api().post(invitationUrl(CENTRE_IDS.skript)).set(asPlatform()).send({})
      expect(empty.body.details).toEqual([
        'email must be shorter than or equal to 254 characters',
        'email must be an email',
      ])
    })
  })

  describe('security (design §12)', () => {
    it('answers a centre admin on the platform host and a platform admin on a centre host with 404', async () => {
      const centreAdmin = await api()
        .post(CENTRES)
        .set({ Host: platformHost, ...getAuthHeader('test-centre-admin') })
        .send(newCentre({ slug: 'sec' }))
      expect(centreAdmin.status).toBe(404)
      const onCentre = await api()
        .post(suspendUrl(CENTRE_IDS.jih))
        .set({ Host: `jih.${TEST_BASE_DOMAIN}`, ...platformAdminToken() })
      expect(onCentre.status).toBe(404)
      expect((await db.centre.findUniqueOrThrow({ where: { id: CENTRE_IDS.jih } })).status).toBe('active')
    })
  })

  describe('XC-20: platform DTOs carry configuration and aggregates only', () => {
    /** Profile, person and e-mail fields: never in a platform schema, except the two allowed below. */
    const PERSONAL = /mail|first|last|phone|birth|person|customer|member|address(?!Street|PostalCode|City)|subject/i
    /** The caller's own identity, and the invitee's address on input (never answered back). */
    const ALLOWED = new Set([
      'PlatformMeDto.email',
      'PlatformMeDto.firstName',
      'PlatformMeDto.lastName',
      'CreateCentreDto.firstAdminEmail',
      'AdminInvitationDto.email',
    ])

    it('no schema reachable from a platform route has a person or e-mail field', () => {
      const doc: OpenAPIObject = createBffDocument(app)
      const schemas = doc.components?.schemas ?? {}
      const seen = new Set<string>()
      const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(visit)
          return
        }
        if (!value || typeof value !== 'object') return
        const ref = (value as { $ref?: unknown }).$ref
        if (typeof ref === 'string') {
          const name = ref.split('/').pop() ?? ''
          if (!seen.has(name)) {
            seen.add(name)
            visit(schemas[name])
          }
          return
        }
        Object.values(value).forEach(visit)
      }
      for (const path of Object.values(doc.paths)) {
        for (const operation of Object.values(path) as { tags?: string[] }[]) {
          if (operation.tags?.includes(PLATFORM_TAG)) visit(operation)
        }
      }
      expect([...seen].sort()).toEqual(
        expect.arrayContaining([
          'AdminInvitationDto',
          'CreateCentreDto',
          'PlatformCentreDto',
          'PlatformCentrePage',
          'PlatformCentreSummaryDto',
          'PlatformMeDto',
        ]),
      )
      const fields = [...seen].flatMap((name) => {
        const properties = (schemas[name] as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
        return Object.keys(properties).map((key) => `${name}.${key}`)
      })
      expect(fields.filter((field) => PERSONAL.test(field.split('.')[1] ?? '') && !ALLOWED.has(field))).toEqual([])
    })
  })
})
