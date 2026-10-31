import { INestApplication } from '@nestjs/common'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PLATFORM_PRISMA_CLIENT } from '../../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { inCentre, seedTestCentres } from '../utils/centre.utils'

const { jih, sever } = CENTRE_IDS
const RLS_VIOLATION = /row-level security policy/
const NOT_MEMBER = /permission denied to set role/

/**
 * Data-migration plan P3, M5, on real logins: `SET ROLE` is checked against the session user, which PGlite's superuser
 * hides. `bts_platform` may become `bts_import`, RLS then binds it although the login has BYPASSRLS, the membership gives
 * the login itself nothing, and the runtime login may not become it at all. Runs only under `npm run test:e2e:pg`.
 */
describe('bts_import on real logins', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let platform: ExtendedPrismaClient
  let batch: { id: string; sourceId: string }

  beforeAll(async () => {
    app = await createTestApp()
    const owner = await seedTestCentres(app)
    platform = app.get<ExtendedPrismaClient>(PLATFORM_PRISMA_CLIENT, { strict: false })
    batch = await inCentre(owner, jih, async (tx) => {
      const source = await tx.importSource.create({ data: { centreId: jih, system: 'csv', label: 'real logins' } })
      const grant = await tx.supportGrant.create({ data: { centreId: jih, reason: 'import role spec' } })
      const row = await tx.importBatch.create({
        data: { centreId: jih, sourceId: source.id, supportGrantId: grant.id, cutoverAt: new Date() },
      })
      return { id: row.id, sourceId: source.id }
    })
  })

  afterAll(async () => {
    await app.close()
  })

  it('a bts_platform login runs SET LOCAL ROLE bts_import, and is itself again after the transaction', async () => {
    const inside = await platform.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_import`
      return tx.$queryRaw`SELECT current_user::text AS role, session_user::text AS login`
    })
    expect(inside).toEqual([{ role: 'bts_import', login: 'bts_platform' }])
    expect(await platform.$queryRaw`SELECT current_user::text AS role`).toEqual([{ role: 'bts_platform' }])
  })

  it('forced RLS binds it there, although the login has BYPASSRLS', async () => {
    const insert = (centreId: string, externalId: string) =>
      platform.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE bts_import`
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
        return tx.$executeRaw`
          INSERT INTO import_external_ref
            (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
          VALUES (${jih}::uuid, ${batch.sourceId}::uuid, ${batch.id}::uuid, 'customer_profile', ${externalId},
                  'entity', 'checksum', now())`
      })
    await expect(insert(sever, 'wrong-centre')).rejects.toThrow(RLS_VIOLATION)
    await expect(insert(jih, 'right-centre')).resolves.toBe(1)
  })

  it('the login itself still cannot update a document or delete an audit entry', async () => {
    await expect(platform.$executeRaw`UPDATE document SET updated_at = now()`).rejects.toThrow(/permission denied/)
    await expect(platform.$executeRaw`DELETE FROM audit_log_entry`).rejects.toThrow(/permission denied/)
  })

  it('a bts_app login cannot become bts_import', async () => {
    const appClient = app.get<ExtendedPrismaClient>(PRISMA_CLIENT, { strict: false })
    await expect(
      appClient.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE bts_import`
      }),
    ).rejects.toThrow(NOT_MEMBER)
  })
})
