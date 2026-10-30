import {
  INestApplication,
  INestApplicationContext,
  Inject,
  InjectionToken,
  Module,
  OnApplicationShutdown,
  Type,
} from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { PGlite } from '@electric-sql/pglite'

import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app.setup'
import { RateLimitConfigData } from '../src/config/app-config.service'
import { PLATFORM_PRISMA_CLIENT } from '../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../src/prisma/prisma.client'
import { SESSION_LOCK, SessionLock } from '../src/prisma/session-lock'
import { RATE_LIMIT_OPTIONS } from '../src/throttling/rate-limit.options'
import { createPgliteClient } from './pglite-db'

const PGLITE_HANDLES = Symbol('PGLITE_HANDLES')

/**
 * Deviation from the brief: PGlite's in-memory/WASM handle isn't released by
 * Prisma's `$disconnect()`, so without this it keeps the process alive after
 * `app.close()` ("Jest did not exit..."). A tiny extra module hooks the raw
 * PGlite instance(s) into Nest's own shutdown lifecycle (`onApplicationShutdown`,
 * which `app.close()` always invokes) so they're closed alongside everything
 * else — no monkey-patching, no change to the `createTestApp(): Promise<INestApplication>`
 * signature specs depend on. Takes an array so MAIN's and SECONDARY's independent
 * PGlite instances are both cleaned up.
 */
function createPgliteCleanupModule(instances: PGlite[]) {
  @Module({
    providers: [{ provide: PGLITE_HANDLES, useValue: instances }],
  })
  class PgliteCleanupModule implements OnApplicationShutdown {
    constructor(@Inject(PGLITE_HANDLES) private readonly instances: PGlite[]) {}
    onApplicationShutdown() {
      return Promise.all(this.instances.map((pglite) => pglite.close()))
    }
  }
  return PgliteCleanupModule
}

/**
 * `SESSION_LOCK` on the PGlite client: the same advisory-lock SQL, on PGlite's single session (it cannot open a second
 * connection, so it never contends; cross-replica exclusion is shown on real PostgreSQL only).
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

interface TestAppOptions {
  /** Replaces the env rate limits (test/config/.env.test sets them out of reach). */
  rateLimits?: RateLimitConfigData
  /** Extra modules, e.g. a spec-local probe controller that runs inside the real request pipeline. */
  imports?: Type[]
  /** Replaces providers of the real app (`overrideProvider`), e.g. a recording fake of a port such as `CLOSURE_IMPACT`. */
  providers?: { provide: InjectionToken; useValue: unknown }[]
}

export async function createTestApp(options: TestAppOptions = {}): Promise<INestApplication> {
  const { client, platformClient, pglite } = await createPgliteClient()
  let builder = Test.createTestingModule({
    imports: [AppModule, createPgliteCleanupModule([pglite]), ...(options.imports ?? [])],
  })
    .overrideProvider(PRISMA_CLIENT)
    .useValue(client)
    // The bts_platform client on the same PGlite adapter: one connection, one transaction mutex (ADR-0031 draft).
    .overrideProvider(PLATFORM_PRISMA_CLIENT)
    .useValue(platformClient)
    .overrideProvider(SESSION_LOCK)
    .useValue(pgliteSessionLock(client))
  if (options.rateLimits) builder = builder.overrideProvider(RATE_LIMIT_OPTIONS).useValue(options.rateLimits)
  for (const { provide, useValue } of options.providers ?? [])
    builder = builder.overrideProvider(provide).useValue(useValue)
  const moduleFixture = await builder.compile()
  const app = moduleFixture.createNestApplication<NestExpressApplication>()
  configureApp(app) // the same HTTP setup as main.ts: trust proxy, /c/<slug> prefix, ValidationPipe
  await app.init()
  return app
}

/**
 * A cron task's application context (`runTask`) on a fresh PGlite database. `beforeBoot` writes rows before the
 * context's lifecycle hooks run, e.g. a data job that must survive the boot.
 */
export async function createTestTaskContext(
  rootModule: Type,
  beforeBoot: (db: ExtendedPrismaClient) => Promise<void> = () => Promise.resolve(),
): Promise<{ context: INestApplicationContext; db: ExtendedPrismaClient }> {
  const { client, platformClient, pglite } = await createPgliteClient()
  await beforeBoot(client)
  const moduleFixture = await Test.createTestingModule({
    imports: [rootModule, createPgliteCleanupModule([pglite])],
  })
    .overrideProvider(PRISMA_CLIENT)
    .useValue(client)
    .overrideProvider(PLATFORM_PRISMA_CLIENT)
    .useValue(platformClient)
    .overrideProvider(SESSION_LOCK)
    .useValue(pgliteSessionLock(client))
    .compile()
  const context = await moduleFixture.init()
  return { context, db: client }
}
