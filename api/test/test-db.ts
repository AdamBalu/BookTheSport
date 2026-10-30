import { ExtendedPrismaClient } from '../src/prisma/prisma.client'
import { SessionLock } from '../src/prisma/session-lock'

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
