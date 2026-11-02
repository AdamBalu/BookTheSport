import { INestApplicationContext } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { MapTilesModule } from '../../src/apis/map-tiles/map-tiles.module'
import { MapTilesService } from '../../src/apis/map-tiles/map-tiles.service'
import { describeError } from '../../src/common/exceptions/error-description'
import { createPrismaClient, ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { seedAuditLog } from './audit-log.seed'
import { seedBenefitCards } from './benefit-cards.seed'
import { seedDefaultNumberSeries } from './billing.seed'
import { seedBookings } from './booking.seed'
import { seedCatalogue } from './catalogue.seed'
import { CENTRE_IDS, seedCentres } from './centres.seed'
import { seedCheckIn } from './check-in.seed'
import { seedCredit } from './credit.seed'
import { seedCustomerData } from './customer-data.seed'
import { seedCustomers } from './customers.seed'
import { seedIdentities } from './identities.seed'
import { seedNotifications } from './notifications.seed'
import { seedPayments } from './payments.seed'
import { seedCoveredSportsPricing, seedPricing } from './pricing.seed'
import { clearProductHoldings, seedProducts } from './products.seed'
import { seedReception } from './reception.seed'
import { SEED_COUNTERS } from './seed-counts'
import { seedSite } from './site.seed'
import { seedStena } from './stena.seed'
import { seedStudentStatus } from './student-status.seed'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/**
 * Tenant tables are under FORCE row level security, so count centre by centre; the explicit `centreId` filter keeps the
 * count right when the owner is a superuser and bypasses RLS.
 */
async function countPerCentre(
  client: ExtendedPrismaClient,
  count: (tx: Tx, centreId: string) => Promise<number>,
): Promise<number> {
  let total = 0
  for (const centreId of Object.values(CENTRE_IDS)) {
    total += await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return count(tx, centreId)
    })
  }
  return total
}

/**
 * The api's own map renderer (MAP_TILE_* config), so a missing or moved seeded map is rendered as a details save does.
 * It needs the api's whole config to validate; without it the seed still runs, keeps stored maps and renders none.
 */
async function createMapRenderer(): Promise<INestApplicationContext | null> {
  try {
    return await NestFactory.createApplicationContext(MapTilesModule, { logger: false, abortOnError: false })
  } catch (err) {
    process.stderr.write(`Seed: no map renderer (${describeError(err)}); stored maps are kept, none is rendered.\n`)
    return null
  }
}

// `npm run seed`: the idempotent dev seed, run as the schema owner (MIGRATION_DATABASE_URL), never as bts_app.
async function seed(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL
  if (!url) {
    throw new Error('MIGRATION_DATABASE_URL is not set; the seed runs as the schema owner (see api/.example.env).')
  }
  const client = createPrismaClient({ url })
  const maps = await createMapRenderer()
  try {
    await seedCentres(client)
    await clearProductHoldings(client)
    await seedDefaultNumberSeries(client)
    await seedIdentities(client)
    await seedSite(client, maps?.get(MapTilesService) ?? null)
    await seedCatalogue(client)
    await seedPricing(client)
    await seedCoveredSportsPricing(client)
    await seedBookings(client)
    await seedCustomers(client)
    await seedReception(client)
    await seedCheckIn(client)
    await seedStudentStatus(client)
    await seedBenefitCards(client)
    await seedNotifications(client)
    await seedAuditLog(client)
    await seedCustomerData(client)
    await seedPayments(client)
    await seedCredit(client)
    await seedProducts(client)
    await seedStena(client)
    const counts: Record<string, number> = {
      centre: await client.centre.count(),
      identity_user_account: await client.userAccount.count(),
    }
    for (const [table, count] of Object.entries(SEED_COUNTERS)) counts[table] = await countPerCentre(client, count)
    const summary = Object.entries(counts)
      .map(([table, n]) => `${table} ${String(n)}`)
      .join(', ')
    process.stdout.write(`Seeded: ${summary}\n`)
  } finally {
    await maps?.close()
    await client.$disconnect()
  }
}

seed().catch((err: unknown) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
