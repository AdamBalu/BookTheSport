import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { seedAuditLog } from '../../prisma/seed/audit-log.seed'
import { seedBenefitCards } from '../../prisma/seed/benefit-cards.seed'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedCheckIn } from '../../prisma/seed/check-in.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { seedCoveredSportsPricing, seedPricing } from '../../prisma/seed/pricing.seed'
import { seedReception } from '../../prisma/seed/reception.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { seedStudentStatus } from '../../prisma/seed/student-status.seed'
import { countInactiveProfiles, inactivityCutoff } from '../../src/customer-data/retention/inactivity'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'
import { inCentre } from '../utils/centre.utils'
import { anonymiseTaskOf } from './retention-fixtures'

const SHORTEST_PERIOD = 12
const DEFAULT_PERIOD = 36

/**
 * Plan P2 and the dev loop's exclusion: what a run by hand does to a freshly seeded database. Every seeded profile was
 * created by the seed, and a creation is activity, so nothing is old enough, at the default period or the shortest one,
 * for at least a year after seeding. T7 adds people backdated on purpose, and this spec names them then.
 */
describe('CustomerAnonymiseTask on a freshly seeded database', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const liveProfiles = async () => {
    let total = 0
    for (const centreId of Object.values(CENTRE_IDS))
      total += await inCentre(db, centreId, (tx) =>
        tx.customerProfile.count({ where: { centreId, anonymisedAt: null } }),
      )
    return total
  }
  const inactiveAt = async (months: number) => {
    let total = 0
    const now = new Date()
    for (const centreId of Object.values(CENTRE_IDS))
      total += await inCentre(db, centreId, (tx) =>
        countInactiveProfiles(tx, centreId, inactivityCutoff('Europe/Prague', months, now)),
      )
    return total
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedCentres(db)
    await seedIdentities(db)
    await seedSite(db, null)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedCoveredSportsPricing(db)
    await seedBookings(db)
    await seedCustomers(db)
    await seedReception(db)
    await seedCheckIn(db)
    await seedStudentStatus(db)
    await seedBenefitCards(db)
    await seedNotifications(db)
    await seedAuditLog(db)
  }, 300_000)

  afterAll(async () => {
    await app.close()
  })

  it('selects nobody at the default period or the shortest', async () => {
    expect(await inactiveAt(DEFAULT_PERIOD)).toBe(0)
    expect(await inactiveAt(SHORTEST_PERIOD)).toBe(0)
  })

  it('a run changes nobody, even if every centre was set to the shortest period', async () => {
    const before = await liveProfiles()
    expect(before).toBeGreaterThan(0)
    await db.centreSettings.updateMany({ data: { anonymiseAfterMonths: SHORTEST_PERIOD } })
    const task = anonymiseTaskOf(app)
    await app.get(ClsService).run(() => task.run())
    expect(await liveProfiles()).toBe(before)
  })
})
