import { randomBytes } from 'node:crypto'
import { Client } from 'pg'

import { CustomLogger } from '../src/logging/logger.service'
import { createPrismaClient } from '../src/prisma/prisma.client'
import { PgSessionLock } from '../src/prisma/session-lock'
import { TestDb } from './test-db'

/** Set by test/config/pg-global-setup.ts (`npm run test:e2e:pg`); absent, the suites run on PGlite. */
export const PG_SMOKE_ENV = 'E2E_PG_SMOKE'

/** The run's migrated template database and the three logins of the dev PostgreSQL (api/.env, ADR-0010). */
export interface PgSmokeRun {
  template: string
  ownerUrl: string
  appUrl: string
  platformUrl: string
}

/** The same connection string on another database of the cluster. */
export function withDatabase(url: string, database: string): string {
  const parsed = new URL(url)
  parsed.pathname = `/${database}`
  return parsed.toString()
}

export function readPgSmokeRun(): PgSmokeRun | null {
  const raw = process.env[PG_SMOKE_ENV]
  return raw ? (JSON.parse(raw) as PgSmokeRun) : null
}

/** Runs `fn` on a short-lived owner connection to the cluster's `postgres` database (CREATE/DROP DATABASE). */
export async function onCluster<T>(ownerUrl: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: withDatabase(ownerUrl, 'postgres'), connectionTimeoutMillis: 3_000 })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

/**
 * Drops the run's template and its per-app copies (`<template>_<hex>`), `WITH (FORCE)` for a connection a failed spec
 * left open; returns how many. Only the run's own: the dev database and other runs' are never matched.
 */
export async function dropRunDatabases(run: PgSmokeRun): Promise<number> {
  return onCluster(run.ownerUrl, async (cluster) => {
    const { rows } = await cluster.query<{ datname: string }>(
      `SELECT datname FROM pg_database WHERE datname = $1 OR datname ~ ('^' || $1 || '_[0-9a-f]{8}$')`,
      [run.template],
    )
    for (const { datname } of rows) await cluster.query(`DROP DATABASE "${datname}" WITH (FORCE)`)
    return rows.length
  })
}

/** Bounds the session lock's connect, like `HTTP_TIMEOUT` does in the app. */
const SESSION_LOCK_CONNECT_TIMEOUT_MS = 5_000

/**
 * A fresh database per test app, copied from the run's migrated template (`CREATE DATABASE … TEMPLATE`, as fast as an
 * in-memory PGlite and just as isolated). The app connects with the real logins, `bts_app` and `bts_platform`, through
 * `@prisma/adapter-pg`, exactly as in production; `owner` is the schema owner. The global teardown drops every copy.
 */
export async function createPgTestDb(run: PgSmokeRun): Promise<TestDb> {
  const database = `${run.template}_${randomBytes(4).toString('hex')}`
  await onCluster(run.ownerUrl, (cluster) => cluster.query(`CREATE DATABASE "${database}" TEMPLATE "${run.template}"`))
  const appUrl = withDatabase(run.appUrl, database)
  const owner = createPrismaClient({ url: withDatabase(run.ownerUrl, database) })
  const logger = new CustomLogger()
  return {
    client: createPrismaClient({ url: appUrl }),
    platformClient: createPrismaClient({ url: withDatabase(run.platformUrl, database) }),
    owner,
    ownerScript: async (sql) => {
      const script = new Client({ connectionString: withDatabase(run.ownerUrl, database) })
      await script.connect()
      try {
        await script.query(sql)
      } finally {
        await script.end()
      }
    },
    // The production lock (PrismaModule's factory reads DATABASE_URL, which .env.test points nowhere).
    sessionLock: new PgSessionLock({
      connectionString: appUrl,
      connectTimeoutMs: SESSION_LOCK_CONNECT_TIMEOUT_MS,
      warn: (record) => {
        logger.warn(record)
      },
    }),
    close: () => owner.$disconnect(),
  }
}
