import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'
import { jihAuditEntries } from './site.utils'

/** jih's time zone (prisma/seed/centres.seed.ts): every local date and minute of the hours specs is read in it. */
export const JIH_TZ = 'Europe/Prague'

/** Seeded ids the hours specs address (prisma/seed/catalogue.seed.ts, `ca7a0000-0000-4000-8000-0000000<kind><nnnn>`). */
export const HOURS_IDS = {
  jihSchedule: 'ca7a0000-0000-4000-8000-000000040001',
  severSchedule: 'ca7a0000-0000-4000-8000-000000040101',
  squashKurt1: 'ca7a0000-0000-4000-8000-000000020001',
  squashKurt2: 'ca7a0000-0000-4000-8000-000000020002',
  squashKurt4: CATALOGUE_IDS.resources.squashKurt4,
  severCourt1: CATALOGUE_IDS.resources.severCourt1,
  floorClosure: CATALOGUE_IDS.closures.squashKurt4Floor,
} as const

/**
 * Back to the seeded hours: jih's schedules, exceptions and closures written by a test are removed (hard, as the
 * owner), the seed restores its own rows, and jih's audit log is emptied so each test counts its own entries.
 */
export async function resetOpeningHours(db: ExtendedPrismaClient): Promise<void> {
  await inCentre(db, CENTRE_IDS.jih, async (tx) => {
    await tx.resourceClosure.deleteMany()
    await tx.openingException.deleteMany()
    await tx.openingHours.deleteMany()
    await tx.openingSchedule.deleteMany()
    await tx.auditLogEntry.deleteMany()
  })
  await seedCatalogue(db)
}

/** jih's audit entries in write order, without the row ids and timestamps. */
export const hoursAuditEntries = async (db: ExtendedPrismaClient) =>
  (await jihAuditEntries(db)).map(({ actorAccountId, actorKind, entityType, entityId, oldValues, newValues }) => ({
    actorAccountId,
    actorKind,
    entityType,
    entityId,
    oldValues,
    newValues,
  }))
