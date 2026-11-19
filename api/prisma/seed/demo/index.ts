import { INestApplicationContext, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { KeycloakAdminModule } from '../../../src/apis/keycloak-admin/keycloak-admin.module'
import { KeycloakAdminService } from '../../../src/apis/keycloak-admin/keycloak-admin.service'
import { MapTilesModule } from '../../../src/apis/map-tiles/map-tiles.module'
import { MapTilesService } from '../../../src/apis/map-tiles/map-tiles.service'
import { describeError } from '../../../src/common/exceptions/error-description'
import { AppConfigService } from '../../../src/config/app-config.service'
import { clsRootModule } from '../../../src/prisma/cls-root'
import { createPrismaClient } from '../../../src/prisma/prisma.client'
import { PrismaModule } from '../../../src/prisma/prisma.module'
import { centreWebHosts } from '../../../src/utils/web-origin.utils'
import { siteSeedDeps } from '../site.seed'
import { BLTC } from './bltc'
import { BOBY } from './boby'
import { CLUBCLASSIC } from './clubclassic'
import { DemoCentre, seedDemoCentre } from './demo-centre'
import { HANGAR } from './hangar'
import { LISEN } from './lisen'
import { ORLAK } from './orlak'
import { PADELPOWERS } from './padelpowers'
import { SPRINT } from './sprint'
import { TENISPARADISE } from './tenisparadise'
import { VICTORIA } from './victoria'

const DEMO_CENTRES: readonly DemoCentre[] = [
  VICTORIA,
  SPRINT,
  HANGAR,
  BLTC,
  BOBY,
  TENISPARADISE,
  PADELPOWERS,
  LISEN,
  CLUBCLASSIC,
  ORLAK,
]

/** Allowlist, as the dev seed's: an unset, mistyped or production ENV never writes a demo centre. */
const DEMO_ENVS: readonly string[] = ['development', 'test', 'local']

/** What the demo seed borrows from the api: the map renderer and the Keycloak web client's redirect hosts. */
@Module({ imports: [clsRootModule({ mountMiddleware: false }), PrismaModule, MapTilesModule, KeycloakAdminModule] })
class DemoSeedModule {}

/**
 * The api's own services, as a centre create uses them; without the api's whole config the seed stops, since a centre
 * whose hosts Keycloak does not know cannot sign anyone in.
 */
async function createServices(): Promise<INestApplicationContext> {
  return NestFactory.createApplicationContext(DemoSeedModule, { logger: false, abortOnError: false })
}

/** Each demo centre's hosts as redirect URIs of the web client, as `PlatformCentresService.create` registers them. */
async function registerWebHosts(app: INestApplicationContext): Promise<void> {
  const config = app.get(AppConfigService)
  const domains = config.tenancy.centreBaseDomains.map((domain) => domain.toLowerCase())
  const hosts = DEMO_CENTRES.flatMap((centre) => centreWebHosts({ slug: centre.slug, customDomain: null }, domains))
  await app.get(KeycloakAdminService).ensureWebRedirectHosts(hosts)
}

/**
 * `npm run seed:demo`: sales-demo centres built from their own public websites, after
 * `npm run seed` and apart from it, so no test or template counts them. Idempotent; runs as the schema owner
 * (MIGRATION_DATABASE_URL), with the api's env for the map renderer and Keycloak.
 */
async function seedDemo(): Promise<void> {
  const env = process.env.ENV ?? ''
  if (!DEMO_ENVS.includes(env))
    throw new Error(`The demo seed runs only with ENV in ${DEMO_ENVS.join(', ')}; got '${env}'.`)
  const url = process.env.MIGRATION_DATABASE_URL
  if (!url) {
    throw new Error('MIGRATION_DATABASE_URL is not set; the seed runs as the schema owner (see api/.example.env).')
  }
  const app = await createServices()
  const client = createPrismaClient({ url })
  try {
    const deps = siteSeedDeps()
    const maps = app.get(MapTilesService)
    for (const centre of DEMO_CENTRES) {
      await seedDemoCentre(client, centre, { deps, maps })
      process.stdout.write(`Demo centre ${centre.slug} seeded.\n`)
    }
    await registerWebHosts(app)
    process.stdout.write(`Web hosts registered: ${DEMO_CENTRES.map((c) => c.slug).join(', ')}.\n`)
  } finally {
    await client.$disconnect()
    await app.close()
  }
}

seedDemo().catch((err: unknown) => {
  process.stderr.write(`Demo seed failed: ${describeError(err)}\n`)
  process.exitCode = 1
})
