import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from './auth.utils'
import { centreUrl, inCentre, seedTestCentres } from './centre.utils'
import { accountIdOf, jihAuditEntries } from './site.utils'

type Method = 'get' | 'post' | 'patch'

/** A 400 from the ValidationPipe, with class-validator's messages. */
export const invalid = (details: string[]) => ({
  statusCode: 400,
  code: 'VALIDATION_FAILED',
  message: 'The request is invalid.',
  details,
})

export const RECORD_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' }
export const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'

/** Fields no catalogue create or update DTO declares (design §10.1). */
const FOREIGN_FIELDS = ['id', 'centreId', 'archivedAt', 'deletedAt', 'sortOrder', 'vatRateBp'] as const
export const FOREIGN_FIELD_VALUES = Object.fromEntries(FOREIGN_FIELDS.map((field) => [field, 1]))
export const FOREIGN_FIELD_ERRORS = FOREIGN_FIELDS.map((field) => `property ${field} should not exist`)

/**
 * Back to the seeded catalogue (prisma/seed/catalogue.seed.ts): rows a test created are deleted (the seed's fixed ids
 * start with `ca7a0000-`), the seeded ones reset, and jih's audit log emptied. As the owner inside each centre, since
 * FORCE row level security applies to the owner too.
 */
async function resetCatalogue(db: ExtendedPrismaClient): Promise<void> {
  for (const centreId of [CENTRE_IDS.jih, CENTRE_IDS.sever]) {
    await inCentre(db, centreId, async (tx) => {
      await tx.$executeRaw`DELETE FROM catalogue_resource_activity
        WHERE resource_id::text NOT LIKE 'ca7a0000-%' OR activity_id::text NOT LIKE 'ca7a0000-%'`
      await tx.$executeRaw`DELETE FROM catalogue_add_on WHERE id::text NOT LIKE 'ca7a0000-%'`
      await tx.$executeRaw`DELETE FROM catalogue_resource WHERE id::text NOT LIKE 'ca7a0000-%'`
      await tx.$executeRaw`DELETE FROM catalogue_activity WHERE id::text NOT LIKE 'ca7a0000-%'`
    })
  }
  await seedCatalogue(db)
  await inCentre(db, CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())
}

/** One spec's app on the seeded centres, identities and catalogue; `reset()` runs before each test. */
export function catalogueSpec() {
  const ctx = {} as { app: INestApplication; db: ExtendedPrismaClient; adminAccountId: string }

  beforeAll(async () => {
    ctx.app = await createTestApp()
    ctx.db = await seedTestCentres(ctx.app)
    await seedIdentities(ctx.db)
    ctx.adminAccountId = await accountIdOf(ctx.db, 'test-centre-admin')
  })

  beforeEach(async () => {
    await resetCatalogue(ctx.db)
  })

  afterAll(async () => {
    await ctx.app.close()
  })

  /** A call at jih (or `slug`) as `identity`, with an optional JSON body. */
  const call = (
    method: Method,
    path: string,
    {
      body,
      identity = 'test-centre-admin',
      slug = 'jih',
    }: { body?: object; identity?: TestUsername; slug?: string } = {},
  ) => {
    const req = request(ctx.app.getHttpServer())[method](centreUrl(slug, path)).set(getAuthHeader(identity))
    return body === undefined ? req : req.send(body)
  }

  /** jih's audit entries without the constant actor kind; the actor is the centre admin unless a test says otherwise. */
  const auditEntries = async () =>
    (await jihAuditEntries(ctx.db)).map(({ actorAccountId, entityType, entityId, oldValues, newValues }) => ({
      actorAccountId,
      entityType,
      entityId,
      oldValues,
      newValues,
    }))

  return { ctx, call, auditEntries }
}
