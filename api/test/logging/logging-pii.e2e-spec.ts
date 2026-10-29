import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const EMAIL = 'jana.novakova@example.com'
const TOKEN = 'Bearer secret-token-value'

describe('LoggingInterceptor (NFR-11)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  it('logs the route template, the query keys and the centre, never query values or credentials', async () => {
    const log = jest.spyOn(app.get(CustomLogger), 'log')
    const run = jest.spyOn(app.get(TenantDb), 'run')

    await request(app.getHttpServer())
      .get(centreUrl('jih', `/${CENTRE_CONTEXT_TAG}?email=${encodeURIComponent(EMAIL)}`))
      .set({ Authorization: TOKEN, 'X-Forwarded-For': '203.0.113.7' })
      .expect(200)

    const records = log.mock.calls.map(([record]) => record as LogRecord)
    const start = records.find((record) => record.code === 'REQUEST_START')
    expect(start).toEqual({
      message: 'Request started',
      code: 'REQUEST_START',
      requestId: expect.any(String),
      resolver: 'CentreContextController#get',
      method: 'GET',
      route: `/${CENTRE_CONTEXT_TAG}`,
      params: {},
      queryKeys: ['email'],
      centreId: CENTRE_IDS.jih,
      headers: expect.objectContaining({ authorization: '[REDACTED]', 'x-forwarded-for': '[REDACTED]' }),
    })
    const logged = JSON.stringify(records)
    expect(logged).not.toContain('jana.novakova')
    expect(logged).not.toContain('secret-token-value')
    expect(logged).not.toContain('203.0.113.7')
    expect(records.map((record) => record.code)).toEqual(['REQUEST_START', 'REQUEST_END'])

    // Request logging is the outermost interceptor: REQUEST_START (call 0) is logged before the tenant transaction opens.
    expect(log.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(run.mock.invocationCallOrder[0] ?? 0)
  })
})
