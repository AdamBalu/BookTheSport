import { createPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS, seedCentres } from './centres.seed'

// `npm run seed`: the idempotent dev seed, run as the schema owner (MIGRATION_DATABASE_URL), never as bts_app.
async function seed(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL
  if (!url) {
    throw new Error('MIGRATION_DATABASE_URL is not set; the seed runs as the schema owner (see api/.example.env).')
  }
  const client = createPrismaClient({ url })
  try {
    await seedCentres(client)
    const centres = await client.centre.count()
    // centre_site is under FORCE row level security (a superuser owner bypasses it), so count centre by centre.
    let sites = 0
    for (const centreId of Object.values(CENTRE_IDS)) {
      sites += await client.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
        return tx.centreSite.count({ where: { centreId } })
      })
    }
    process.stdout.write(`Seeded: centre ${String(centres)}, centre_site ${String(sites)}\n`)
  } finally {
    await client.$disconnect()
  }
}

seed().catch((err: unknown) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
