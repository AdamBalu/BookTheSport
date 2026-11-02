import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPGlite } from 'pglite-prisma-adapter'
import { PGlite } from '@electric-sql/pglite'
import { btree_gin } from '@electric-sql/pglite/contrib/btree_gin'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'

import { createPrismaClient, ExtendedPrismaClient } from '../src/prisma/prisma.client'
import { SessionLock } from '../src/prisma/session-lock'
import { TestDb } from './test-db'

const MIGRATIONS_DIR = join(__dirname, '..', 'prisma', 'migrations')

/**
 * The roles every environment provisions before migrating (ADR-0010; dev: docker/postgres/init/01-roles.sql).
 * NOLOGIN here: PGlite has one superuser session, so RLS is exercised through `SET LOCAL ROLE bts_app`.
 */
const PROVISION_ROLES =
  'CREATE ROLE bts_app NOLOGIN; CREATE ROLE bts_platform NOLOGIN BYPASSRLS; CREATE ROLE bts_identity_writer NOLOGIN; ' +
  'CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS; CREATE ROLE bts_customer_erasure NOLOGIN BYPASSRLS; ' +
  'CREATE ROLE bts_import NOLOGIN NOBYPASSRLS; GRANT bts_app TO bts_import; ' +
  'GRANT bts_import TO bts_platform WITH INHERIT FALSE, SET TRUE;'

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

/**
 * `SESSION_LOCK` on the PGlite client: the same advisory-lock SQL, on PGlite's single session (it cannot open a second
 * connection, so it never contends; cross-replica exclusion is shown on real PostgreSQL only, test/pg/).
 */
const pgliteSessionLock = (client: ExtendedPrismaClient): SessionLock => ({
  async run(name, fn) {
    await client.$executeRaw`SELECT pg_advisory_lock(hashtextextended(${name}, 0))`
    try {
      return await fn()
    } finally {
      await client.$executeRaw`SELECT pg_advisory_unlock(hashtextextended(${name}, 0))`
    }
  },
})

/**
 * A fresh in-memory database. The platform client is a second client on the same adapter instance, so both share its
 * one transaction mutex (design §3); the superuser session is the owner too. PGlite's in-memory/WASM handle isn't
 * released by Prisma's `$disconnect()`, so `close` closes it (else "Jest did not exit...").
 */
export async function createPgliteTestDb(): Promise<TestDb> {
  const pglite = new PGlite({ extensions: { btree_gin, btree_gist, citext, pg_trgm, unaccent } }) // in-memory, isolated per call
  await pglite.exec(PROVISION_ROLES)
  await applyMigrations(pglite)
  const adapter = new PrismaPGlite(pglite)
  const client = createPrismaClient({ adapter })
  return {
    client,
    platformClient: createPrismaClient({ adapter }),
    owner: client,
    ownerScript: async (sql) => {
      await pglite.exec(sql)
    },
    sessionLock: pgliteSessionLock(client),
    close: () => pglite.close(),
  }
}
