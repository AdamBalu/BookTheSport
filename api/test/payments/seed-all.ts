import { seedAuditLog } from '../../prisma/seed/audit-log.seed'
import { seedBenefitCards } from '../../prisma/seed/benefit-cards.seed'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedCheckIn } from '../../prisma/seed/check-in.seed'
import { seedCredit } from '../../prisma/seed/credit.seed'
import { seedCustomerData } from '../../prisma/seed/customer-data.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { seedPayments } from '../../prisma/seed/payments.seed'
import { seedCoveredSportsPricing, seedPricing } from '../../prisma/seed/pricing.seed'
import { clearProductHoldings, seedProducts } from '../../prisma/seed/products.seed'
import { seedReception } from '../../prisma/seed/reception.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { seedStena } from '../../prisma/seed/stena.seed'
import { seedStudentStatus } from '../../prisma/seed/student-status.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'

/** The money seeds stand on everything before them: the same order as `prisma/seed/index.ts`. */
export async function seedAll(db: ExtendedPrismaClient): Promise<void> {
  await seedCentres(db)
  await clearProductHoldings(db)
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
  await seedCustomerData(db)
  await seedPayments(db)
  await seedCredit(db)
  await seedProducts(db)
  await seedStena(db)
}
