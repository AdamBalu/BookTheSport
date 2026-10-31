import { INestApplication } from '@nestjs/common'
import { performance } from 'node:perf_hooks'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_LIST_EXPORT_PATH } from '../../src/customer-data/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'

const { jih } = CENTRE_IDS
const URL = centreUrl('jih', `/${CUSTOMERS_TAG}/${CUSTOMER_LIST_EXPORT_PATH}`)
const PROFILES = 50_000
/** Customer-data design §4.3: the list export at 50 000 profiles. Its transaction has the same limit. */
const BUDGET_MS = 30_000
const BULK_TX = { maxWait: 10_000, timeout: 600_000 }

/** Design §4.3, §11 T3, §13.14: the whole file and its 50 000 access rows, in one transaction, on real PostgreSQL. */
describe('Customer list export performance', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${jih}, true)`
      await tx.$executeRaw`
        CREATE TEMP TABLE vol ON COMMIT DROP AS
        SELECT g AS n, gen_random_uuid() AS id FROM generate_series(1, ${PROFILES}::int) g`
      await tx.$executeRaw`
        INSERT INTO customer_profile (id, centre_id, language, phone_e164, email_normalized, updated_at)
        SELECT id, ${jih}::uuid, 'cs', '+42073' || lpad(n::text, 7, '0'), 'volume' || n || '@example.cz', now() FROM vol`
      await tx.$executeRaw`
        INSERT INTO customer_person (id, centre_id, customer_profile_id, first_name, last_name, updated_at)
        SELECT gen_random_uuid(), ${jih}::uuid, id, 'Jméno' || n, 'Příjmení' || n, now() FROM vol`
      await tx.$executeRaw`
        INSERT INTO customer_consent (centre_id, customer_profile_id, kind, granted, source, given_at, updated_at)
        SELECT ${jih}::uuid, id, 'marketing', n % 2 = 0, 'sign_up', now(), now() FROM vol`
    }, BULK_TX)
    await db.$executeRaw`ANALYZE customer_profile`
    await db.$executeRaw`ANALYZE customer_person`
    await db.$executeRaw`ANALYZE customer_consent`
  }, 600_000)

  afterAll(async () => {
    await app.close()
  })

  it(`answers POST /customers/export at ${String(PROFILES)} profiles in under ${String(BUDGET_MS)} ms`, async () => {
    const started = performance.now()
    const res = await request(app.getHttpServer()).post(URL).set(getAuthHeader('test-centre-admin')).expect(200)
    const elapsed = performance.now() - started
    process.stdout.write(`\n  list export: ${String(Math.round(elapsed))} ms, ${String(res.text.length)} characters\n`)
    expect(res.text.split('\r\n').length).toBeGreaterThan(PROFILES)
    expect(elapsed).toBeLessThan(BUDGET_MS)
    const logged = await db.personalDataAccess.count({ where: { centreId: jih, kind: 'export' } })
    expect(logged).toBeGreaterThanOrEqual(PROFILES)
  }, 120_000)
})
