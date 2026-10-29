import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { HEALTH_PATH } from '../../src/health/health.controller'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const CONTEXT_PATH = `/${CENTRE_CONTEXT_TAG}`
const LIMIT = 3
const UNLIMITED = 100_000
const RATE_LIMITED = { statusCode: 429, code: 'RATE_LIMITED', message: 'Too many requests.' }

describe('CentreThrottlerGuard', () => {
  const exhaust = async (app: INestApplication, slug: string) => {
    for (let i = 0; i < LIMIT; i++) {
      await request(app.getHttpServer()).get(centreUrl(slug, CONTEXT_PATH)).expect(200)
    }
  }

  describe.each([
    ['client (centre + IP)', { clientPerMinute: LIMIT, centrePerMinute: UNLIMITED, missPerMinute: UNLIMITED }],
    ['centre', { clientPerMinute: UNLIMITED, centrePerMinute: LIMIT, missPerMinute: UNLIMITED }],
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
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0)
      expect(res.body).toEqual(RATE_LIMITED)

      await exhaust(app, 'sever')
    })

    it('never limits /health', async () => {
      for (let i = 0; i < LIMIT * 2; i++) {
        await request(app.getHttpServer()).get(HEALTH_PATH).expect(200)
      }
    })
  })

  describe('the miss limiter (addresses that resolve to no centre)', () => {
    let app: INestApplication
    let db: ExtendedPrismaClient

    beforeAll(async () => {
      app = await createTestApp({
        rateLimits: { clientPerMinute: UNLIMITED, centrePerMinute: UNLIMITED, missPerMinute: LIMIT },
      })
      db = await seedTestCentres(app)
      await request(app.getHttpServer()).get(centreUrl('jih', CONTEXT_PATH)).expect(200) // jih is now cached
    })

    afterAll(async () => {
      await app.close()
    })

    it('answers 429 RATE_LIMITED to a client that keeps probing unknown centres; known centres still answer', async () => {
      for (let i = 0; i < LIMIT; i++) {
        await request(app.getHttpServer())
          .get(centreUrl(`nope-${String(i)}`, CONTEXT_PATH))
          .expect(404)
      }
      const res = await request(app.getHttpServer()).get(centreUrl('nope-again', CONTEXT_PATH))
      expect(res.status).toBe(429)
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0)
      expect(res.body).toEqual(RATE_LIMITED)

      // The client is now blocked: an address the resolver has not cached gets 429 without a database lookup.
      const lookup = jest.spyOn(db.centre, 'findFirst')
      const unknown = await request(app.getHttpServer()).get(centreUrl('nope-more', CONTEXT_PATH))
      expect(unknown.status).toBe(429)
      expect(Number(unknown.headers['retry-after'])).toBeGreaterThan(0)
      expect(unknown.body).toEqual(RATE_LIMITED)
      const known = await request(app.getHttpServer()).get(centreUrl('sever', CONTEXT_PATH))
      expect(known.status).toBe(429)
      expect(Number(known.headers['retry-after'])).toBeGreaterThan(0)
      expect(lookup).not.toHaveBeenCalled()

      // A centre already in the resolver cache still answers.
      await request(app.getHttpServer()).get(centreUrl('jih', CONTEXT_PATH)).expect(200)
      lookup.mockRestore()
    })
  })
})
