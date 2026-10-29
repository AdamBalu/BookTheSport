import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPGlite } from 'pglite-prisma-adapter'
import { PGlite } from '@electric-sql/pglite'

import { createPrismaClient, ExtendedPrismaClient } from '../src/prisma/prisma.client'

const MIGRATIONS_DIR = join(__dirname, '..', 'prisma', 'migrations')

/** Applies every committed migration.sql in order — tests always run on the exact schema prod will get. */
async function applyMigrations(db: PGlite): Promise<void> {
  const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
  for (const dir of dirs) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'))
  }
}

export async function createPgliteClient(): Promise<{
  client: ExtendedPrismaClient
  pglite: PGlite
}> {
  const pglite = new PGlite() // in-memory, isolated per call
  await applyMigrations(pglite)
  const adapter = new PrismaPGlite(pglite)
  return { client: createPrismaClient({ adapter }), pglite }
}
