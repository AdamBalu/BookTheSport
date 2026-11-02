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
import { Test, TestingModuleBuilder } from '@nestjs/testing'

import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app.setup'
import { RateLimitConfigData } from '../src/config/app-config.service'
import { PLATFORM_PRISMA_CLIENT } from '../src/platform/db/platform-prisma.client'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../src/prisma/prisma.client'
import { SESSION_LOCK } from '../src/prisma/session-lock'
import { RATE_LIMIT_OPTIONS } from '../src/throttling/rate-limit.options'
import { createPgTestDb, readPgSmokeRun } from './pg-db'
import { createPgliteTestDb } from './pglite-db'
import { OWNER_CLIENT, OWNER_SCRIPT, TestDb } from './test-db'

const TEST_DB = Symbol('TEST_DB')

/** PGlite in memory, or a throwaway database on the real PostgreSQL under `npm run test:e2e:pg` (test/pg-db.ts). */
function createTestDb(): Promise<TestDb> {
  const run = readPgSmokeRun()
  return run ? createPgTestDb(run) : createPgliteTestDb()
}

/**
 * A tiny extra module that hooks the test database into Nest's own shutdown lifecycle (`onApplicationShutdown`, which
 * `app.close()` always invokes): what Prisma's `$disconnect()` leaves open — PGlite's in-memory/WASM handle, the owner
 * client — closes alongside everything else, with no change to the `createTestApp(): Promise<INestApplication>`
 * signature specs depend on. It also provides the owner client (`ownerDb`).
 */
function createTestDbModule(db: TestDb) {
  @Module({
    providers: [
      { provide: TEST_DB, useValue: db },
      { provide: OWNER_CLIENT, useValue: db.owner },
      { provide: OWNER_SCRIPT, useValue: db.ownerScript },
    ],
  })
  class TestDbModule implements OnApplicationShutdown {
    constructor(@Inject(TEST_DB) private readonly db: TestDb) {}
    onApplicationShutdown() {
      return this.db.close()
    }
  }
  return TestDbModule
}

/**
 * The app's clients and session lock replaced by the test database's. On PGlite the platform client shares the tenant
 * client's adapter: one connection, one transaction mutex (ADR-0031 draft).
 */
const withTestDb = (builder: TestingModuleBuilder, db: TestDb): TestingModuleBuilder =>
  builder
    .overrideProvider(PRISMA_CLIENT)
    .useValue(db.client)
    .overrideProvider(PLATFORM_PRISMA_CLIENT)
    .useValue(db.platformClient)
    .overrideProvider(SESSION_LOCK)
    .useValue(db.sessionLock)

export interface TestAppOptions {
  /** Replaces the env rate limits (test/config/.env.test sets them out of reach). */
  rateLimits?: RateLimitConfigData
  /** Extra modules, e.g. a spec-local probe controller that runs inside the real request pipeline. */
  imports?: Type[]
  /** Replaces providers of the real app (`overrideProvider`), e.g. a recording fake of a port such as `CLOSURE_IMPACT`. */
  providers?: { provide: InjectionToken; useValue: unknown }[]
}

export async function createTestApp(options: TestAppOptions = {}): Promise<INestApplication> {
  const db = await createTestDb()
  let builder = withTestDb(
    Test.createTestingModule({
      imports: [AppModule, createTestDbModule(db), ...(options.imports ?? [])],
    }),
    db,
  )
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
 * A cron task's application context (`runTask`) on a fresh test database. `beforeBoot` writes rows (as the owner)
 * before the context's lifecycle hooks run, e.g. a data job that must survive the boot. `providers` replaces providers
 * of the root module, e.g. a port's binding.
 */
export async function createTestTaskContext(
  rootModule: Type,
  beforeBoot: (db: ExtendedPrismaClient) => Promise<void> = () => Promise.resolve(),
  providers: NonNullable<TestAppOptions['providers']> = [],
): Promise<{ context: INestApplicationContext; db: ExtendedPrismaClient }> {
  const db = await createTestDb()
  await beforeBoot(db.owner)
  let builder = withTestDb(Test.createTestingModule({ imports: [rootModule, createTestDbModule(db)] }), db)
  for (const { provide, useValue } of providers) builder = builder.overrideProvider(provide).useValue(useValue)
  const moduleFixture = await builder.compile()
  const context = await moduleFixture.init()
  return { context, db: db.owner }
}
