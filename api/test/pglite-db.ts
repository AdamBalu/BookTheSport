import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPGlite } from 'pglite-prisma-adapter'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'

import { createPrismaClient, ExtendedPrismaClient } from '../src/prisma/prisma.client'

const MIGRATIONS_DIR = join(__dirname, '..', 'prisma', 'migrations')

/**
 * The roles every environment provisions before migrating (ADR-0010; dev: docker/postgres/init/01-roles.sql).
 * NOLOGIN here: PGlite has one superuser session, so RLS is exercised through `SET LOCAL ROLE bts_app`.
 */
const PROVISION_ROLES =
  'CREATE ROLE bts_app NOLOGIN; CREATE ROLE bts_platform NOLOGIN BYPASSRLS; CREATE ROLE bts_identity_writer NOLOGIN;'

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
  /** A second client on the same adapter instance, so both share its one transaction mutex (design §3). */
  platformClient: ExtendedPrismaClient
  pglite: PGlite
}> {
  const pglite = new PGlite({ extensions: { btree_gist } }) // in-memory, isolated per call
  await pglite.exec(PROVISION_ROLES)
  await applyMigrations(pglite)
  const adapter = new PrismaPGlite(pglite)
  return { client: createPrismaClient({ adapter }), platformClient: createPrismaClient({ adapter }), pglite }
}
