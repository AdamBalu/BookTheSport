import { INestApplication } from '@nestjs/common'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { seedTestCentres } from '../utils/centre.utils'

/** A fresh app with the seeded centres and test identities; returns the owner client too. */
export async function createCustomerTestApp(): Promise<{ app: INestApplication; db: ExtendedPrismaClient }> {
  const app = await createTestApp()
  const db = await seedTestCentres(app)
  await seedIdentities(db)
  return { app, db }
}
