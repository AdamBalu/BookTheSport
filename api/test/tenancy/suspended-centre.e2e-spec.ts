import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { CENTRE_CONTEXT_SCRIPT_PATH, CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { ME_TAG } from '../../src/customer/config'
import { FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PUBLIC_PATH, SITE_TAG } from '../../src/site/config'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { ALL_MODULES_ON, centreUrl, seedTestCentres } from '../utils/centre.utils'

const SITE_PUBLIC = `/${SITE_TAG}/${PUBLIC_PATH}`
const ME_PATH = `/${ME_TAG}`
const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const SCRIPT_PATH = `/${CENTRE_CONTEXT_SCRIPT_PATH}`
const SCRIPT_PREFIX = 'window.__CENTRE_CONTEXT__='
const JIH_LOGO = `/${FILES_TAG}/${SITE_DOCUMENT_IDS.jihLogo}`
/** jih's seeded custom domain. */
const JIH_DOMAIN = 'sportcentrum-jih.test'
const SUSPENDED_AT = new Date('2026-10-01T08:00:00.000Z')

/** ADR-0014: a 5xx body is generic; the code alone tells the web what to show. */
const CENTRE_SUSPENDED = { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }

describe('Suspended centre (PLT-2, design §5)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const zapad = (path: string) => centreUrl('zapad', path)
  const jih = (path: string) => centreUrl('jih', path)

  /** What the T3a suspend / reactivate endpoints do: the row, then the resolver cache for the slug and the domain. */
  const setJihStatus = async (status: 'active' | 'suspended') => {
    await db.centre.update({
      where: { id: CENTRE_IDS.jih },
      data: { status, suspendedAt: status === 'suspended' ? SUSPENDED_AT : null },
    })
    const resolver = app.get(CentreResolver)
    resolver.invalidate('jih')
    resolver.invalidate(JIH_DOMAIN)
  }

  describe('[GET] /site/public', () => {
    it('answers 503 CENTRE_SUSPENDED on a suspended centre', async () => {
      const res = await api().get(zapad(SITE_PUBLIC))
      expect(res.status).toBe(503)
      expect(res.body).toEqual(CENTRE_SUSPENDED)
    })

    it('still answers 200 on an active centre', async () => {
      await api().get(jih(SITE_PUBLIC)).expect(200)
    })
  })

  describe('[GET] /me (Review Focus 2: suspended mid-session)', () => {
    it.each([
      ['a customer token', getAuthHeader('test-customer')],
      ['a staff token', getAuthHeader('test-centre-admin')],
      ['a garbage token', { Authorization: 'Bearer garbage' }],
      ['no token', {}],
    ])('answers 503 before authentication, with %s', async (_case, headers) => {
      const res = await api().get(zapad(ME_PATH)).set(headers)
      expect(res.status).toBe(503)
      expect(res.body).toEqual(CENTRE_SUSPENDED)
    })
  })

  describe('@AvailableWhenSuspended() routes', () => {
    it('[GET] /centre-context answers 200 with suspended: true', async () => {
      const res = await api().get(zapad(CONTEXT_PATH))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        id: CENTRE_IDS.zapad,
        slug: 'zapad',
        name: 'Sportcentrum Západ',
        status: 'suspended',
        suspended: true,
        prelive: false,
        currency: 'CZK',
        defaultLanguage: 'cs',
        timezone: 'Europe/Prague',
        look: expect.objectContaining({ fontPair: 'manrope', logo: null }),
        offers: {
          passes: false,
          memberships: false,
          vouchers: false,
          voucherCodes: false,
          discountCodes: false,
          racketSport: false,
          documentGroup: false,
        },
        modules: ALL_MODULES_ON,
        paymentsTestMode: false,
        trial: null,
      })
    })

    it('[GET] /centre-context.js answers 200 with suspended: true', async () => {
      const res = await api().get(zapad(SCRIPT_PATH))
      expect(res.status).toBe(200)
      expect(JSON.parse(res.text.slice(SCRIPT_PREFIX.length, -1))).toEqual(
        expect.objectContaining({ id: CENTRE_IDS.zapad, status: 'suspended', suspended: true }),
      )
    })

    it('[GET] /files/:documentId serves the public logo of a suspended centre', async () => {
      await setJihStatus('suspended')
      try {
        await api().get(jih(SITE_PUBLIC)).expect(503)
        const res = await api().get(jih(JIH_LOGO))
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toBe('image/png')
      } finally {
        await setJihStatus('active')
      }
    })
  })

  describe('custom domain and reactivation', () => {
    it('answers 503 on a suspended centre resolved via its custom domain', async () => {
      await setJihStatus('suspended')
      try {
        const res = await api().get(SITE_PUBLIC).set('Host', JIH_DOMAIN)
        expect(res.status).toBe(503)
        expect(res.body).toEqual(CENTRE_SUSPENDED)
      } finally {
        await setJihStatus('active')
      }
    })

    it('serves the centre again on the next request after reactivation and invalidate', async () => {
      await setJihStatus('suspended')
      await api().get(jih(SITE_PUBLIC)).expect(503)
      await api().get(SITE_PUBLIC).set('Host', JIH_DOMAIN).expect(503)

      await setJihStatus('active')
      await api().get(jih(SITE_PUBLIC)).expect(200)
      await api().get(SITE_PUBLIC).set('Host', JIH_DOMAIN).expect(200)
      const context = await api().get(jih(CONTEXT_PATH)).expect(200)
      expect(context.body).toEqual(expect.objectContaining({ status: 'active', suspended: false }))
    })

    it('keeps serving the cached answer until invalidate: the 60 s residual on other replicas', async () => {
      await api().get(jih(SITE_PUBLIC)).expect(200)
      await db.centre.update({
        where: { id: CENTRE_IDS.jih },
        data: { status: 'suspended', suspendedAt: SUSPENDED_AT },
      })
      try {
        await api().get(jih(SITE_PUBLIC)).expect(200)
      } finally {
        await setJihStatus('active')
      }
    })
  })
})
