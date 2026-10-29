import { INestApplication, Inject, Module, OnApplicationShutdown, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PGlite } from '@electric-sql/pglite'

import { AppModule } from '../src/app.module'
import { PRISMA_CLIENT } from '../src/prisma/prisma.client'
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

export async function createTestApp(): Promise<INestApplication> {
  const { client, pglite } = await createPgliteClient()
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule, createPgliteCleanupModule([pglite])],
  })
    .overrideProvider(PRISMA_CLIENT)
    .useValue(client)
    .compile()
  const app = moduleFixture.createNestApplication()
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
  await app.init()
  return app
}
