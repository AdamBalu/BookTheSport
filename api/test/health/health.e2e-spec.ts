import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { HEALTH_PATH } from '../../src/health/health.controller'
import { createTestApp } from '../create-app'

describe('HealthController', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('GET /health is public and reports the database up', async () => {
    const res = await request(app.getHttpServer()).get(HEALTH_PATH)
    expect(res.status).toBe(200)
    expect(res.body.info).toEqual({ mainDatabase: { status: 'up' } })
  })
})
