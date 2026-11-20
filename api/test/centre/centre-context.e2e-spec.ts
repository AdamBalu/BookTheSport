import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { createTestApp } from '../create-app'
import { ALL_MODULES_ON, centreUrl, inCentre, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'
import { BASE_ACCENT_PALETTE } from '../utils/look.fixtures'

const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const SCRIPT_PATH = `/${CENTRE_CONTEXT_SCRIPT_PATH}`
const SCRIPT_PREFIX = 'window.__CENTRE_CONTEXT__='

/** The Keycloak pages' origin (KEYCLOAK_PUBLIC_ORIGIN in test/config/.env.test). */
const KEYCLOAK_ORIGIN = 'http://localhost:8180'

/** The derived palettes (rule R2) of the seeded colours; jih's accent is the base, so its accent fields are verbatim. */
const JIH_LOOK = {
  fontPair: 'manrope',
  logo: null,
  palette: BASE_ACCENT_PALETTE,
}

const SEVER_LOOK = {
  fontPair: 'manrope',
  logo: null,
  palette: {
    light: {
      accent: '#F5D547',
      onAccent: '#201B08',
      accentTint: '#FEFCF2',
      accentStrong: '#887300',
      accentInk: '#867100',
      secondary: '#1D4ED8',
      onSecondary: '#FFFFFF',
    },
    dark: {
      accent: '#FAD400',
      onAccent: '#201B08',
      accentTint: '#404022',
      accentStrong: '#FFE477',
      accentInk: '#FAD400',
      secondary: '#1D4ED8',
      onSecondary: '#FFFFFF',
    },
  },
}

const SKRIPT_LOOK = {
  fontPair: 'manrope',
  logo: null,
  palette: {
    light: {
      accent: '#6D28D9',
      onAccent: '#FFFFFF',
      accentTint: '#F5F0FC',
      accentStrong: '#511BA4',
      accentInk: '#6D28D9',
      secondary: '#14202B',
      onSecondary: '#FFFFFF',
    },
    dark: {
      accent: '#9972FF',
      onAccent: '#1B1829',
      accentTint: '#2E2F50',
      accentStrong: '#BAA8FF',
      accentInk: '#9972FF',
      secondary: '#14202B',
      onSecondary: '#FFFFFF',
    },
  },
}

const NO_OFFERS = {
  passes: false,
  memberships: false,
  vouchers: false,
  voucherCodes: false,
  discountCodes: false,
  racketSport: false,
  documentGroup: false,
}

const JIH = {
  id: CENTRE_IDS.jih,
  slug: 'jih',
  name: 'Sportcentrum Jih',
  status: 'active',
  suspended: false,
  prelive: false,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  look: JIH_LOOK,
  offers: NO_OFFERS,
  modules: ALL_MODULES_ON,
  paymentsTestMode: false,
  trial: null,
}

const SEVER = {
  id: CENTRE_IDS.sever,
  slug: 'sever',
  name: 'Sportcentrum Sever',
  status: 'active',
  suspended: false,
  prelive: false,
  currency: 'EUR',
  defaultLanguage: 'en',
  timezone: 'Europe/Bratislava',
  look: SEVER_LOOK,
  offers: NO_OFFERS,
  modules: ALL_MODULES_ON,
  paymentsTestMode: false,
  trial: null,
}

const SKRIPT = {
  id: CENTRE_IDS.skript,
  slug: 'skript',
  name: 'Sportcentrum <script>alert(1)</script>',
  status: 'active',
  suspended: false,
  prelive: false,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  look: SKRIPT_LOOK,
  offers: NO_OFFERS,
  modules: ALL_MODULES_ON,
  paymentsTestMode: false,
  trial: null,
}

const CENTRE_NOT_FOUND = { statusCode: 404, code: 'CENTRE_NOT_FOUND', message: 'No centre is served at this address.' }

describe('CentreContextController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  describe('[GET] /centre-context', () => {
    it('resolves the centre from the /c/<slug> path prefix', async () => {
      const res = await api().get(centreUrl('jih', CONTEXT_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(JIH)
    })

    it('resolves a single label under the base domain', async () => {
      const res = await api().get(CONTEXT_PATH).set('Host', `sever.${TEST_BASE_DOMAIN}`)
      expect(res.status).toBe(200)
      expect(res.body).toEqual(SEVER)
    })

    it('resolves the custom domain', async () => {
      const res = await api().get(CONTEXT_PATH).set('Host', 'sportcentrum-jih.test')
      expect(res.status).toBe(200)
      expect(res.body).toEqual(JIH)
    })

    it('strips the prefix in front of a query string', async () => {
      const context = await api().get(`${centreUrl('jih', CONTEXT_PATH)}?x=1`)
      expect(context.status).toBe(200)
      expect(context.body).toEqual(JIH)
    })

    it('answers with Vary: Host, X-Forwarded-Host, Origin and Cache-Control: private, no-cache', async () => {
      const res = await api().get(centreUrl('jih', CONTEXT_PATH))
      expect(res.headers.vary).toBe('Host, X-Forwarded-Host, Origin')
      expect(res.headers['cache-control']).toBe('private, no-cache')
    })

    it('allows no other cross-origin use: the web reaches the api same-origin through /api (ADR-0009)', async () => {
      const preflight = await api()
        .options(centreUrl('jih', CONTEXT_PATH))
        .set({ Origin: 'http://evil.test', 'Access-Control-Request-Method': 'GET' })
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
      const evil = await api().get(centreUrl('jih', CONTEXT_PATH)).set({ Origin: 'https://evil.example' }).expect(200)
      expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    })

    it('allows the Keycloak origin to read the JSON, without credentials (ADR-0027 draft)', async () => {
      const res = await api().get(centreUrl('sever', CONTEXT_PATH)).set({ Origin: KEYCLOAK_ORIGIN }).expect(200)
      expect(res.headers['access-control-allow-origin']).toBe(KEYCLOAK_ORIGIN)
      expect(res.headers['access-control-allow-credentials']).toBeUndefined()
      expect(res.body).toEqual(SEVER)
    })

    it('reads a stored unreadable colour as its suggestion: reading never fails (design §2)', async () => {
      await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.centreSite.update({ where: { centreId: CENTRE_IDS.jih }, data: { accentColor: '#D9534F' } }),
      )
      try {
        const res = await api().get(centreUrl('jih', CONTEXT_PATH)).expect(200)
        expect(res.body.look.palette.light).toMatchObject({ accent: '#DD5652', onAccent: '#291513' })
      } finally {
        await inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.centreSite.update({ where: { centreId: CENTRE_IDS.jih }, data: { accentColor: '#0F7C6E' } }),
        )
      }
    })

    it('ignores X-Forwarded-Host without TRUST_PROXY', async () => {
      const res = await api().get(CONTEXT_PATH).set('X-Forwarded-Host', `sever.${TEST_BASE_DOMAIN}`)
      expect(res.status).toBe(404)
      expect(res.body).toEqual(CENTRE_NOT_FOUND)
    })

    it('caches a miss until the resolver is invalidated for that slug', async () => {
      await api().get(centreUrl('nova', CONTEXT_PATH)).expect(404)
      const created = await db.centre.create({
        data: { slug: 'nova', name: 'Nova', currency: 'CZK', defaultLanguage: 'cs' },
      })
      await api().get(centreUrl('nova', CONTEXT_PATH)).expect(404)

      app.get(CentreResolver).invalidate('nova')
      const res = await api().get(centreUrl('nova', CONTEXT_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expect.objectContaining({ id: created.id, slug: 'nova' }))
    })

    it('resolves an upper-case host', async () => {
      const res = await api().get(CONTEXT_PATH).set('Host', `JIH.${TEST_BASE_DOMAIN.toUpperCase()}:8080`)
      expect(res.status).toBe(200)
      expect(res.body).toEqual(JIH)
    })

    it('answers the name raw: escaping is the client renderer’s job (XC-19)', async () => {
      const res = await api().get(centreUrl('skript', CONTEXT_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual(SKRIPT)
    })

    it.each([
      ['an unknown prefix slug', centreUrl('nope', CONTEXT_PATH), undefined],
      ['an invalid prefix slug', centreUrl('-jih', CONTEXT_PATH), undefined],
      ['the bare base domain', CONTEXT_PATH, TEST_BASE_DOMAIN],
      ['two labels under the base domain', CONTEXT_PATH, `a.b.${TEST_BASE_DOMAIN}`],
      ['the base domain inside a foreign domain', CONTEXT_PATH, `jih.${TEST_BASE_DOMAIN}.evil.com`],
      ['a trailing dot', CONTEXT_PATH, `jih.${TEST_BASE_DOMAIN}.`],
      ['localhost', CONTEXT_PATH, 'localhost'],
    ])('answers 404 CENTRE_NOT_FOUND for %s', async (_case, url, host) => {
      const req = api().get(url)
      const res = await (host ? req.set('Host', host) : req)
      expect(res.status).toBe(404)
      expect(res.body).toEqual(CENTRE_NOT_FOUND)
    })

    it('is public: a garbage bearer token is ignored', async () => {
      const res = await api().get(centreUrl('jih', CONTEXT_PATH)).set({ Authorization: 'Bearer garbage' })
      expect(res.status).toBe(200)
      expect(res.body).toEqual(JIH)
    })

    it('still resolves a suspended centre, so the web can say so (not a 404)', async () => {
      const suspended = await db.centre.create({
        data: {
          slug: 'zavreno',
          name: 'Zavřeno',
          status: 'suspended',
          suspendedAt: new Date('2026-10-01T08:00:00.000Z'), // CHECK centre_suspension_consistent
          currency: 'EUR',
          defaultLanguage: 'en',
        },
      })
      const res = await api().get(centreUrl('zavreno', CONTEXT_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        id: suspended.id,
        slug: 'zavreno',
        name: 'Zavřeno',
        status: 'suspended',
        suspended: true,
        prelive: false,
        currency: 'EUR',
        defaultLanguage: 'en',
        timezone: 'Europe/Prague',
        look: null,
        offers: NO_OFFERS,
        modules: ALL_MODULES_ON,
        paymentsTestMode: false,
        trial: null,
      })
    })

    it('answers a trial with its expiry and marks every trial response noindex (trial design §3.3, §6 S5)', async () => {
      const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60_000)
      const trial = await db.centre.create({
        data: {
          slug: 'trial-ctx7qa',
          name: 'Zkouška',
          currency: 'CZK',
          defaultLanguage: 'cs',
          kind: 'trial',
          trialExpiresAt: expiresAt,
        },
      })

      const res = await api().get(centreUrl('trial-ctx7qa', CONTEXT_PATH))

      expect(res.status).toBe(200)
      expect(res.headers['x-robots-tag']).toBe('noindex')
      expect(res.body).toEqual({
        id: trial.id,
        slug: 'trial-ctx7qa',
        name: 'Zkouška',
        status: 'active',
        suspended: false,
        prelive: false,
        currency: 'CZK',
        defaultLanguage: 'cs',
        timezone: 'Europe/Prague',
        look: null,
        offers: NO_OFFERS,
        modules: ALL_MODULES_ON,
        paymentsTestMode: false,
        trial: { expiresAt: expiresAt.toISOString() },
      })
      const script = await api().get(centreUrl('trial-ctx7qa', SCRIPT_PATH))
      expect(script.headers['x-robots-tag']).toBe('noindex')
    })

    it('says whether the active gateway account is a test one (no account, live account: false)', async () => {
      const paymentsTestMode = async () =>
        ((await api().get(centreUrl('jih', CONTEXT_PATH)).expect(200)).body as { paymentsTestMode: boolean })
          .paymentsTestMode
      const connect = (testMode: boolean) =>
        inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.paymentGatewayAccount.create({
            data: {
              centreId: CENTRE_IDS.jih,
              provider: 'comgate',
              merchantId: 'context-merchant',
              secretCiphertext: Buffer.from('not-a-secret'),
              keyRef: 'context-key',
              testMode,
              wentLiveAt: testMode ? null : new Date(),
            },
          }),
        )
      const archive = (id: string) =>
        inCentre(db, CENTRE_IDS.jih, (tx) =>
          tx.paymentGatewayAccount.update({ where: { id }, data: { archivedAt: new Date() } }),
        )

      await expect(paymentsTestMode()).resolves.toBe(false)
      const test = await connect(true)
      await expect(paymentsTestMode()).resolves.toBe(true)
      await archive(test.id)
      const live = await connect(false)
      await expect(paymentsTestMode()).resolves.toBe(false)
      await archive(live.id)
      await expect(paymentsTestMode()).resolves.toBe(false)
    })

    it('marks no real centre noindex', async () => {
      const res = await api().get(centreUrl('jih', CONTEXT_PATH))
      expect(res.headers['x-robots-tag']).toBeUndefined()
    })
  })

  describe('[GET] /centre-context.js', () => {
    it('serves the escaped boot script with no-cache, an ETag and nosniff', async () => {
      const res = await api().get(centreUrl('skript', SCRIPT_PATH)).set({ Origin: KEYCLOAK_ORIGIN })
      expect(res.status).toBe(200)
      expect(res.headers['content-type']).toBe('application/javascript; charset=utf-8')
      expect(res.headers['cache-control']).toBe('private, no-cache')
      expect(res.headers.vary).toBe('Host, X-Forwarded-Host')
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect(res.headers['access-control-allow-origin']).toBeUndefined()
      expect(res.headers.etag).toEqual(expect.any(String))
      expect(res.text).toBe(
        `${SCRIPT_PREFIX}{"id":"${CENTRE_IDS.skript}","slug":"skript",` +
          '"name":"Sportcentrum \\u003cscript\\u003ealert(1)\\u003c/script\\u003e","status":"active",' +
          '"suspended":false,"prelive":false,"currency":"CZK","defaultLanguage":"cs","timezone":"Europe/Prague",' +
          `"look":${JSON.stringify(SKRIPT_LOOK)},"offers":${JSON.stringify(NO_OFFERS)},"modules":${JSON.stringify(ALL_MODULES_ON)},"paymentsTestMode":false,"trial":null};`,
      )
      expect(res.text).not.toContain('</script')
      expect(JSON.parse(res.text.slice(SCRIPT_PREFIX.length, -1))).toEqual(SKRIPT)
    })

    it('escapes &, > and the JavaScript line terminators U+2028 / U+2029', async () => {
      await db.centre.create({
        data: { slug: 'radky', name: 'A&B\u2028C\u2029D>', currency: 'CZK', defaultLanguage: 'cs' },
      })
      const res = await api().get(centreUrl('radky', SCRIPT_PATH))
      expect(res.status).toBe(200)
      expect(res.text).toContain('"name":"A\\u0026B\\u2028C\\u2029D\\u003e"')
      expect(res.text).not.toMatch(/[<>&\u2028\u2029]/)
    })

    it('answers 304 to a matching If-None-Match', async () => {
      const first = await api().get(centreUrl('jih', SCRIPT_PATH))
      const res = await api().get(centreUrl('jih', SCRIPT_PATH)).set('If-None-Match', String(first.headers.etag))
      expect(res.status).toBe(304)
    })

    it('serves null when no centre resolves (the web shows CentreNotFound)', async () => {
      const res = await api().get(SCRIPT_PATH).set('Host', TEST_BASE_DOMAIN)
      expect(res.status).toBe(200)
      expect(res.text).toBe(`${SCRIPT_PREFIX}null;`)
    })
  })
})
