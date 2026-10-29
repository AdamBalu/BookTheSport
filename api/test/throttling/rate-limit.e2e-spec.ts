import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { HEALTH_PATH } from '../../src/health/health.controller'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const LIMIT = 3
const RATE_LIMITED = { statusCode: 429, code: 'RATE_LIMITED', message: 'Too many requests.' }

describe('CentreThrottlerGuard', () => {
  const exhaust = async (app: INestApplication, slug: string) => {
    for (let i = 0; i < LIMIT; i++) {
      await request(app.getHttpServer()).get(centreUrl(slug, CONTEXT_PATH)).expect(200)
    }
  }

  describe.each([
    ['client (centre + IP)', { clientPerMinute: LIMIT, centrePerMinute: 100_000 }],
    ['centre', { clientPerMinute: 100_000, centrePerMinute: LIMIT }],
  ])('the %s limiter', (_name, rateLimits) => {
    let app: INestApplication

    beforeAll(async () => {
      app = await createTestApp({ rateLimits })
      await seedTestCentres(app)
    })

    afterAll(async () => {
      await app.close()
    })

    it('answers 429 RATE_LIMITED past the limit, and a throttled centre does not throttle another', async () => {
      await exhaust(app, 'jih')
      const res = await request(app.getHttpServer()).get(centreUrl('jih', CONTEXT_PATH))
      expect(res.status).toBe(429)
      expect(res.body).toEqual(RATE_LIMITED)

      await exhaust(app, 'sever')
    })

    it('never limits /health', async () => {
      for (let i = 0; i < LIMIT * 2; i++) {
        await request(app.getHttpServer()).get(HEALTH_PATH).expect(200)
      }
    })
  })
})
