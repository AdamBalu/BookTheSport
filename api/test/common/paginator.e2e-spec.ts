import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ACTIVITIES_PATH, CATALOGUE_TAG } from '../../src/catalogue/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`

/**
 * `PaginatedQuery` (customers T1, the resources-opening-hours open question): whole page sizes of at least 1 and whole
 * page numbers, through a list that extends the base class unchanged (`GET /catalogue/activities`).
 */
describe('PaginatedQuery', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
    await seedIdentities(await seedTestCentres(app))
  })

  afterAll(async () => {
    await app.close()
  })

  const list = (query: string) =>
    request(app.getHttpServer())
      .get(centreUrl('jih', `${ACTIVITIES}?${query}`))
      .set(getAuthHeader('test-reception'))

  it.each([
    ['pageSize=0', ['pageSize must not be less than 1']],
    ['pageSize=1.5', ['pageSize must be an integer number']],
    ['pageNumber=0.5', ['pageNumber must be an integer number']],
    ['pageNumber=-1', ['pageNumber must not be less than 0']],
    ['pageSize=1001', ['pageSize must not be greater than 1000']],
  ])('rejects %s with 400 VALIDATION_FAILED', async (query, details) => {
    const res = await list(query)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'The request is invalid.',
      details,
    })
  })

  it('accepts the smallest page and a later page number', async () => {
    const res = await list('pageSize=1&pageNumber=3')
    expect(res.status).toBe(200)
    expect(res.body).toEqual(expect.objectContaining({ pageSize: 1, pageNumber: 3 }))
  })
})
