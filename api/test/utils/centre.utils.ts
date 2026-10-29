import { INestApplication } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'

/** CENTRE_BASE_DOMAINS in test/config/.env.test. */
export const TEST_BASE_DOMAIN = 'bookthesport.test'

/** The dev/test path prefix (CENTRE_PATH_PREFIX_ENABLED): `/c/<slug><path>`. */
export const centreUrl = (slug: string, path: string): string => `/c/${slug}${path}`

/** The seeded centres jih, sever and skript (prisma/seed/centres.seed.ts); returns the owner client. */
export async function seedTestCentres(app: INestApplication): Promise<ExtendedPrismaClient> {
  const db = app.get<ExtendedPrismaClient>(PRISMA_CLIENT)
  await seedCentres(db)
  return db
}
