import { INestApplicationContext } from '@nestjs/common'

import { ExtendedPrismaClient } from '../src/prisma/prisma.client'
import { SessionLock } from '../src/prisma/session-lock'

/** The schema owner of a test app's database: `PRISMA_CLIENT` is the `bts_app` login on real PostgreSQL. */
export const OWNER_CLIENT = Symbol('OWNER_CLIENT')

/**
 * The owner client of a test app (or task context), for seeding and inspecting its database. Here, not in
 * `create-app.ts`: helpers that import it must not load `AppModule`, whose config is read at import time (specs such as
 * trust-proxy set env vars before they import `createTestApp`).
 */
export const ownerDb = (app: INestApplicationContext): ExtendedPrismaClient => app.get(OWNER_CLIENT)

/**
 * One test app's database: PGlite in memory (`npm run test:e2e`) or a throwaway database on a real PostgreSQL
 * (`npm run test:e2e:pg`). `client` and `platformClient` replace the app's `PRISMA_CLIENT` and `PLATFORM_PRISMA_CLIENT`;
 * `owner` is the schema owner that specs seed and inspect through.
 */
export interface TestDb {
  client: ExtendedPrismaClient
  platformClient: ExtendedPrismaClient
  owner: ExtendedPrismaClient
  sessionLock: SessionLock
  /** Releases what the app's own shutdown does not (the app disconnects `client` and `platformClient` itself). */
  close: () => Promise<void>
}
