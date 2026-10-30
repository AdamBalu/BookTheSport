import { INestApplication } from '@nestjs/common'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ownerDb } from '../test-db'

/** CENTRE_BASE_DOMAINS in test/config/.env.test. */
export const TEST_BASE_DOMAIN = 'bookthesport.test'

/** The dev/test path prefix (CENTRE_PATH_PREFIX_ENABLED): `/c/<slug><path>`. */
export const centreUrl = (slug: string, path: string): string => `/c/${slug}${path}`

/**
 * The seeded centres (prisma/seed/centres.seed.ts) with their default booking rules, written as a new centre gets them
 * (the migration's backfill ran before they existed); returns the owner client.
 */
export async function seedTestCentres(app: INestApplication): Promise<ExtendedPrismaClient> {
  const db = ownerDb(app)
  await seedCentres(db)
  await seedDefaultBookingRules(db)
  return db
}

/** A transaction of the owner client, as `$transaction` hands it to its callback. */
export type OwnerTx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/** As the owner with a centre set: FORCE row level security applies to the owner too (ADR-0010). */
export const inCentre = <T>(db: ExtendedPrismaClient, centreId: string, fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
    return fn(tx)
  })

/** As the runtime role in one transaction, optionally with a centre set: what the api does per request. */
export const asApp = <T>(
  db: ExtendedPrismaClient,
  centreId: string | null,
  fn: (tx: OwnerTx) => Promise<T>,
): Promise<T> =>
  db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE bts_app`
    if (centreId) await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
    return fn(tx)
  })
