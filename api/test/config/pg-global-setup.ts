import { parse } from 'dotenv'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { dropRunDatabases, onCluster, PG_SMOKE_ENV, PgSmokeRun, withDatabase } from '../pg-db'

const API_DIR = join(__dirname, '..', '..')
/** The cluster-wide roles the migrations grant to (docker/postgres/init/01-roles.sql); no migration creates roles. */
const ROLES = [
  'bts_app',
  'bts_platform',
  'bts_identity_writer',
  'bts_customer_search',
  'bts_customer_erasure',
  'bts_import',
]

/** The dev logins (api/.env, else the placeholders of api/.example.env): the owner migrates, the app roles run. */
function devLogins(): Omit<PgSmokeRun, 'template'> {
  const file = [join(API_DIR, '.env'), join(API_DIR, '.example.env')].find((path) => existsSync(path))
  const env = file ? parse(readFileSync(file)) : {}
  const read = (key: string) => {
    const value = env[key]
    if (!value) throw new Error(`test:e2e:pg needs ${key} in api/.env or api/.example.env.`)
    return value
  }
  return {
    ownerUrl: read('MIGRATION_DATABASE_URL'),
    appUrl: read('DATABASE_URL'),
    platformUrl: read('PLATFORM_DATABASE_URL'),
  }
}

/** The existing cluster roles of `ROLES`, or null when PostgreSQL cannot be reached. */
async function existingRoles(ownerUrl: string): Promise<string[] | null> {
  try {
    const { rows } = await onCluster(ownerUrl, (cluster) =>
      cluster.query<{ rolname: string }>('SELECT rolname FROM pg_roles WHERE rolname = ANY($1)', [ROLES]),
    )
    return rows.map((row) => row.rolname)
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message || err.name : String(err)
    process.stdout.write(
      `\n  SKIPPED test:e2e:pg: PostgreSQL is not reachable at ${new URL(ownerUrl).host} (${reason}).\n` +
        '  Start the dev stack (`docker compose up -d` in the repo root) and run it again.\n\n',
    )
    return null
  }
}

/**
 * `npm run test:e2e:pg`: creates `bookthesport_smoke_<pid>` on the dev PostgreSQL and migrates it with
 * `prisma migrate deploy` as the owner, exactly as production is migrated (the grants to the cluster roles come from
 * the migrations). Every test app gets a copy of it (test/pg-db.ts); pg-global-teardown.ts drops them all. Without a
 * reachable PostgreSQL the run is skipped, loudly, with exit code 0: the smoke run is not part of `verify`.
 */
export default async function pgGlobalSetup(): Promise<void> {
  const logins = devLogins()
  const roles = await existingRoles(logins.ownerUrl)
  if (roles === null) process.exit(0)
  const missing = ROLES.filter((role) => !roles.includes(role))
  if (missing.length > 0) {
    throw new Error(`The dev PostgreSQL lacks the roles ${missing.join(', ')} (docker/postgres/init/01-roles.sql).`)
  }
  const run: PgSmokeRun = { template: `bookthesport_smoke_${String(process.pid)}`, ...logins }
  await onCluster(run.ownerUrl, (cluster) => cluster.query(`CREATE DATABASE "${run.template}"`))
  try {
    execFileSync(
      process.execPath,
      [join(API_DIR, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
      {
        cwd: API_DIR,
        env: { ...process.env, MIGRATION_DATABASE_URL: withDatabase(run.ownerUrl, run.template) },
        stdio: 'pipe',
      },
    )
  } catch (err: unknown) {
    await dropRunDatabases(run)
    const { stdout, stderr } = err as { stdout?: Buffer; stderr?: Buffer }
    throw new Error(`prisma migrate deploy failed on ${run.template}: ${String(stdout)}${String(stderr)}`, {
      cause: err,
    })
  }
  process.env[PG_SMOKE_ENV] = JSON.stringify(run)
  process.stdout.write(`\n  test:e2e:pg on ${new URL(run.ownerUrl).host}, template database ${run.template}\n`)
}
