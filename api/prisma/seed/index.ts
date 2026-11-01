import { INestApplicationContext } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

import { MapTilesModule } from '../../src/apis/map-tiles/map-tiles.module'
import { MapTilesService } from '../../src/apis/map-tiles/map-tiles.service'
import { describeError } from '../../src/common/exceptions/error-description'
import { createPrismaClient, ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { seedAuditLog } from './audit-log.seed'
import { seedBenefitCards } from './benefit-cards.seed'
import { seedDefaultNumberSeries } from './billing.seed'
import { seedBookings } from './booking.seed'
import { seedCatalogue } from './catalogue.seed'
import { CENTRE_IDS, seedCentres } from './centres.seed'
import { seedCheckIn } from './check-in.seed'
import { seedCredit } from './credit.seed'
import { seedCustomerData } from './customer-data.seed'
import { seedCustomers } from './customers.seed'
import { seedIdentities } from './identities.seed'
import { seedNotifications } from './notifications.seed'
import { seedPayments } from './payments.seed'
import { seedCoveredSportsPricing, seedPricing } from './pricing.seed'
import { clearProductHoldings, seedProducts } from './products.seed'
import { seedReception } from './reception.seed'
import { seedSite } from './site.seed'
import { seedStudentStatus } from './student-status.seed'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/**
 * Tenant tables are under FORCE row level security, so count centre by centre; the explicit `centreId` filter keeps the
 * count right when the owner is a superuser and bypasses RLS.
 */
async function countPerCentre(
  client: ExtendedPrismaClient,
  count: (tx: Tx, centreId: string) => Promise<number>,
): Promise<number> {
  let total = 0
  for (const centreId of Object.values(CENTRE_IDS)) {
    total += await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return count(tx, centreId)
    })
  }
  return total
}

/**
 * The api's own map renderer (MAP_TILE_* config), so a missing or moved seeded map is rendered as a details save does.
 * It needs the api's whole config to validate; without it the seed still runs, keeps stored maps and renders none.
 */
async function createMapRenderer(): Promise<INestApplicationContext | null> {
  try {
    return await NestFactory.createApplicationContext(MapTilesModule, { logger: false, abortOnError: false })
  } catch (err) {
    process.stderr.write(`Seed: no map renderer (${describeError(err)}); stored maps are kept, none is rendered.\n`)
    return null
  }
}

// `npm run seed`: the idempotent dev seed, run as the schema owner (MIGRATION_DATABASE_URL), never as bts_app.
async function seed(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL
  if (!url) {
    throw new Error('MIGRATION_DATABASE_URL is not set; the seed runs as the schema owner (see api/.example.env).')
  }
  const client = createPrismaClient({ url })
  const maps = await createMapRenderer()
  try {
    await seedCentres(client)
    await clearProductHoldings(client)
    await seedDefaultNumberSeries(client)
    await seedIdentities(client)
    await seedSite(client, maps?.get(MapTilesService) ?? null)
    await seedCatalogue(client)
    await seedPricing(client)
    await seedCoveredSportsPricing(client)
    await seedBookings(client)
    await seedCustomers(client)
    await seedReception(client)
    await seedCheckIn(client)
    await seedStudentStatus(client)
    await seedBenefitCards(client)
    await seedNotifications(client)
    await seedAuditLog(client)
    await seedCustomerData(client)
    await seedPayments(client)
    await seedCredit(client)
    await seedProducts(client)
    const counts = {
      centre: await client.centre.count(),
      centre_site: await countPerCentre(client, (tx, centreId) => tx.centreSite.count({ where: { centreId } })),
      identity_user_account: await client.userAccount.count(),
      identity_staff_member: await countPerCentre(client, (tx, centreId) =>
        tx.staffMember.count({ where: { centreId } }),
      ),
      customer_profile: await countPerCentre(client, (tx, centreId) =>
        tx.customerProfile.count({ where: { centreId } }),
      ),
      customer_profile_blocked: await countPerCentre(client, (tx, centreId) =>
        tx.customerProfile.count({ where: { centreId, blockedAt: { not: null } } }),
      ),
      customer_profile_merged: await countPerCentre(client, (tx, centreId) =>
        tx.customerProfile.count({ where: { centreId, mergedIntoId: { not: null } } }),
      ),
      customer_profile_anonymised: await countPerCentre(client, (tx, centreId) =>
        tx.customerProfile.count({ where: { centreId, anonymisedAt: { not: null } } }),
      ),
      customer_note: await countPerCentre(client, (tx, centreId) => tx.customerNote.count({ where: { centreId } })),
      customer_duplicate_dismissal: await countPerCentre(client, (tx, centreId) =>
        tx.customerDuplicateDismissal.count({ where: { centreId } }),
      ),
      centre_support_grant: await countPerCentre(client, (tx, centreId) =>
        tx.supportGrant.count({ where: { centreId } }),
      ),
      customer_person: await countPerCentre(client, (tx, centreId) => tx.person.count({ where: { centreId } })),
      customer_consent: await countPerCentre(client, (tx, centreId) => tx.consentRecord.count({ where: { centreId } })),
      document: await countPerCentre(client, (tx, centreId) => tx.document.count({ where: { centreId } })),
      centre_photo: await countPerCentre(client, (tx, centreId) => tx.centrePhoto.count({ where: { centreId } })),
      catalogue_activity: await countPerCentre(client, (tx, centreId) => tx.activity.count({ where: { centreId } })),
      catalogue_resource: await countPerCentre(client, (tx, centreId) => tx.resource.count({ where: { centreId } })),
      catalogue_resource_activity: await countPerCentre(client, (tx, centreId) =>
        tx.resourceActivity.count({ where: { centreId } }),
      ),
      catalogue_add_on: await countPerCentre(client, (tx, centreId) => tx.addOn.count({ where: { centreId } })),
      catalogue_opening_schedule: await countPerCentre(client, (tx, centreId) =>
        tx.openingSchedule.count({ where: { centreId } }),
      ),
      catalogue_opening_hours: await countPerCentre(client, (tx, centreId) =>
        tx.openingHours.count({ where: { centreId } }),
      ),
      catalogue_opening_exception: await countPerCentre(client, (tx, centreId) =>
        tx.openingException.count({ where: { centreId } }),
      ),
      catalogue_resource_closure: await countPerCentre(client, (tx, centreId) =>
        tx.resourceClosure.count({ where: { centreId } }),
      ),
      pricing_customer_group: await countPerCentre(client, (tx, centreId) =>
        tx.customerGroup.count({ where: { centreId } }),
      ),
      pricing_group_membership: await countPerCentre(client, (tx, centreId) =>
        tx.customerGroupMembership.count({ where: { centreId } }),
      ),
      pricing_price_list: await countPerCentre(client, (tx, centreId) => tx.priceList.count({ where: { centreId } })),
      pricing_price_row: await countPerCentre(client, (tx, centreId) => tx.priceRow.count({ where: { centreId } })),
      pricing_price_cell: await countPerCentre(client, (tx, centreId) => tx.priceCell.count({ where: { centreId } })),
      pricing_surcharge: await countPerCentre(client, (tx, centreId) => tx.surcharge.count({ where: { centreId } })),
      centre_settings: await countPerCentre(client, (tx, centreId) => tx.centreSettings.count({ where: { centreId } })),
      booking_cancellation_policy: await countPerCentre(client, (tx, centreId) =>
        tx.cancellationPolicy.count({ where: { centreId } }),
      ),
      booking_cancellation_tier: await countPerCentre(client, (tx, centreId) =>
        tx.cancellationTier.count({ where: { centreId } }),
      ),
      sales_order: await countPerCentre(client, (tx, centreId) => tx.order.count({ where: { centreId } })),
      sales_order_line: await countPerCentre(client, (tx, centreId) => tx.orderLine.count({ where: { centreId } })),
      sales_order_due_part: await countPerCentre(client, (tx, centreId) =>
        tx.orderDuePart.count({ where: { centreId } }),
      ),
      booking: await countPerCentre(client, (tx, centreId) => tx.booking.count({ where: { centreId } })),
      booking_participant: await countPerCentre(client, (tx, centreId) =>
        tx.bookingParticipant.count({ where: { centreId } }),
      ),
      booking_event: await countPerCentre(client, (tx, centreId) => tx.bookingEvent.count({ where: { centreId } })),
      booking_watch: await countPerCentre(client, (tx, centreId) => tx.bookingWatch.count({ where: { centreId } })),
      checkin_attendance: await countPerCentre(client, (tx, centreId) => tx.attendance.count({ where: { centreId } })),
      checkin_kiosk: await countPerCentre(client, (tx, centreId) => tx.checkInKiosk.count({ where: { centreId } })),
      benefit_provider: await countPerCentre(client, (tx, centreId) =>
        tx.benefitProvider.count({ where: { centreId } }),
      ),
      benefit_coverage: await countPerCentre(client, (tx, centreId) =>
        tx.benefitCoverage.count({ where: { centreId } }),
      ),
      benefit_card_use: await countPerCentre(client, (tx, centreId) =>
        tx.benefitCardUse.count({ where: { centreId } }),
      ),
      notification_outbox: await countPerCentre(client, (tx, centreId) =>
        tx.notificationOutbox.count({ where: { centreId } }),
      ),
      centre_company: await countPerCentre(client, (tx, centreId) => tx.centreCompany.count({ where: { centreId } })),
      payment_gateway_account: await countPerCentre(client, (tx, centreId) =>
        tx.paymentGatewayAccount.count({ where: { centreId, archivedAt: null } }),
      ),
      ledger_transaction: await countPerCentre(client, (tx, centreId) =>
        tx.ledgerTransaction.count({ where: { centreId } }),
      ),
      product: await countPerCentre(client, (tx, centreId) => tx.product.count({ where: { centreId } })),
      product_pass: await countPerCentre(client, (tx, centreId) => tx.pass.count({ where: { centreId } })),
      product_pass_use: await countPerCentre(client, (tx, centreId) => tx.passUse.count({ where: { centreId } })),
      product_membership: await countPerCentre(client, (tx, centreId) => tx.membership.count({ where: { centreId } })),
      product_gift_voucher: await countPerCentre(client, (tx, centreId) =>
        tx.giftVoucher.count({ where: { centreId } }),
      ),
      product_discount_code: await countPerCentre(client, (tx, centreId) =>
        tx.discountCode.count({ where: { centreId } }),
      ),
      product_discount_code_redemption: await countPerCentre(client, (tx, centreId) =>
        tx.discountCodeRedemption.count({ where: { centreId } }),
      ),
      customer_credit_account: await countPerCentre(client, (tx, centreId) =>
        tx.ledgerAccount.count({ where: { centreId, kind: 'customer_credit' } }),
      ),
      payment: await countPerCentre(client, (tx, centreId) => tx.payment.count({ where: { centreId } })),
      payment_refund: await countPerCentre(client, (tx, centreId) => tx.refund.count({ where: { centreId } })),
      billing_document: await countPerCentre(client, (tx, centreId) =>
        tx.billingDocument.count({ where: { centreId } }),
      ),
      audit_log_entry: await countPerCentre(client, (tx, centreId) => tx.auditLogEntry.count({ where: { centreId } })),
      audit_personal_data_access: await countPerCentre(client, (tx, centreId) =>
        tx.personalDataAccess.count({ where: { centreId } }),
      ),
    }
    const summary = Object.entries(counts)
      .map(([table, n]) => `${table} ${String(n)}`)
      .join(', ')
    process.stdout.write(`Seeded: ${summary}\n`)
  } finally {
    await maps?.close()
    await client.$disconnect()
  }
}

seed().catch((err: unknown) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
