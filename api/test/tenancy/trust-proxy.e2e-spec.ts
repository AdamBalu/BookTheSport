import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { centreUrl, seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'

const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const LIMIT = 3
const UNLIMITED = 100_000
const PROXY_SEEN_CLIENT = '203.0.113.9'

/**
 * TRUST_PROXY=1: one ingress in front of the api. The config is read when AppModule is first loaded, so the variable
 * is set before `createTestApp` is imported (jest gives every spec file its own module registry and process.env).
 */
describe('TRUST_PROXY=1 (one trusted ingress hop)', () => {
  let app: INestApplication
  const previous = process.env.TRUST_PROXY

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1'
    const { createTestApp } = await import('../create-app')
    app = await createTestApp({
      rateLimits: {
        clientPerMinute: LIMIT,
        centrePerMinute: UNLIMITED,
        missPerMinute: UNLIMITED,
        platformPerMinute: UNLIMITED,
        trialPerMinute: UNLIMITED,
      },
    })
    await seedTestCentres(app)
    // Booting the app in a fresh module registry outruns the 30 s default when the whole suite loads the machine.
  }, 120_000)

  afterAll(async () => {
    await app.close()
    process.env.TRUST_PROXY = previous
  })

  const api = () => request(app.getHttpServer())

  it('honours X-Forwarded-Host set by the ingress', async () => {
    const res = await api().get(CONTEXT_PATH).set('X-Forwarded-Host', `sever.${TEST_BASE_DOMAIN}`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(expect.objectContaining({ id: CENTRE_IDS.sever }))
  })

  it('keys the client limit on the address the ingress saw, not on client-supplied X-Forwarded-For entries', async () => {
    for (let i = 0; i < LIMIT; i++) {
      await api()
        .get(centreUrl('jih', CONTEXT_PATH))
        .set('X-Forwarded-For', `198.51.100.${String(i)}, ${PROXY_SEEN_CLIENT}`)
        .expect(200)
    }
    const spoofed = await api()
      .get(centreUrl('jih', CONTEXT_PATH))
      .set('X-Forwarded-For', `198.51.100.250, ${PROXY_SEEN_CLIENT}`)
    expect(spoofed.status).toBe(429)

    await api().get(centreUrl('jih', CONTEXT_PATH)).set('X-Forwarded-For', '192.0.2.44').expect(200)
  })
})
