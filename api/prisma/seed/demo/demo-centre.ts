import { CentreStatus, Currency, Language } from '../../../generated/prisma'
import { defaultBookingRows } from '../../../src/booking/rules/default-booking-rules'
import { SampleCentre, writeSampleCentre } from '../../../src/platform/trials/sample/sample-centre'
import { seedDeskProfile } from '../../../src/platform/trials/sample/sample-customers'
import { plannedIds, plannedOrderIdOf } from '../../../src/platform/trials/sample/sample-demand'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { defaultNumberSeriesRows, localYearOf } from '../../../src/sales/billing/default-number-series'
import { writeBookings } from '../booking.seed'
import { inCentre, Tx } from '../customers.seed'
import { ProfileSeed, seedProfile, TEST_IDENTITIES } from '../identities.seed'
import { seedSeal, STENA_MERCHANT } from '../payments.seed'
import { rowId } from '../pricing.seed'
import { clearHoldings } from '../products.seed'
import { resetDeskProfiles } from '../reception.seed'
import { seedCentreSite, SeedDeps, SeedMapRenderer, SiteSeed } from '../site.seed'
import { seedStaff } from '../stena.seed'

/**
 * `de7000<centre, two digits>-0000-4000-8000-0000000<kind><nnnn>`: a demo centre's fixed ids, apart from every dev seed's.
 * Centres 1–9 keep the ids they had when the number was one digit (`de70000<n>`).
 */
export const demoId =
  (centre: number) =>
  (kind: number, n: number): string =>
    `de7000${String(centre).padStart(2, '0')}-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

/** A sales-demo centre: the sample its admin would set up, on a centre row of its own with its look and test-customer. */
export interface DemoCentre extends SampleCentre {
  id: string
  slug: string
  name: string
  brand: { accentColor: string; secondaryColor: string; tertiaryColor: string | null }
  site: SiteSeed
  /** test-customer's profile here, so a demo can sign in and book at once. */
  customer: ProfileSeed
}

/** The centre row: a Czech centre in Prague time, active, with the modules that fit what it runs. */
const centreRow = (demo: DemoCentre) => ({
  id: demo.id,
  slug: demo.slug,
  name: demo.name,
  currency: Currency.CZK,
  defaultLanguage: Language.cs,
  timezone: 'Europe/Prague',
  customDomain: null,
  status: CentreStatus.active,
  suspendedAt: null,
  ...demo.modules,
})

/** What `PlatformCentresService.create` writes with a new centre, each row only when missing. */
async function seedCentreDefaults(tx: Tx, centreId: string, timezone: string): Promise<void> {
  const rows = defaultBookingRows(centreId)
  if ((await tx.centreSettings.count({ where: { centreId } })) === 0)
    await tx.centreSettings.create({ data: rows.settings })
  if ((await tx.cancellationPolicy.count({ where: { centreId, archivedAt: null } })) === 0)
    await tx.cancellationPolicy.create({ data: rows.policy })
  if ((await tx.benefitProvider.count({ where: { centreId } })) === 0)
    await tx.benefitProvider.create({ data: rows.benefitProvider })
  await tx.numberSeries.createMany({
    data: defaultNumberSeriesRows(centreId, localYearOf(new Date(), timezone)),
    skipDuplicates: true,
  })
}

async function seedPeople(tx: Tx, demo: DemoCentre): Promise<void> {
  const { id: accountId } = await tx.userAccount.findUniqueOrThrow({
    where: { keycloakSubject: TEST_IDENTITIES['test-customer'].subject },
    select: { id: true },
  })
  await seedProfile(tx, demo.customer, { 'test-customer': accountId })
  for (const profile of demo.deskProfiles) await seedDeskProfile(tx, demo.id, profile)
  await resetDeskProfiles(tx, [demo.customer.id, ...demo.deskProfiles.map((p) => p.id)])
}

/**
 * One demo centre, written as a new centre plus what its admin would set up: the centre with its modules, its look and
 * public details, the defaults every centre gets, the catalogue, groups and price lists, MultiSport, the company and its
 * series, a test gateway, test-reception and test-centre-admin as staff, test-customer and a few desk customers, the
 * products, and the sales and bookings the desk would have made around today. Every rerun first takes the centre's
 * holdings back and writes the same rows again (fixed ids); a person's own rows stay unless they clash with a seeded one.
 */
export async function seedDemoCentre(
  client: ExtendedPrismaClient,
  demo: DemoCentre,
  site: { deps: SeedDeps; maps: SeedMapRenderer | null },
): Promise<void> {
  const row = centreRow(demo)
  await client.centre.upsert({ where: { id: demo.id }, create: row, update: row })
  await inCentre(client, demo.id, (tx) =>
    tx.centreSite.upsert({
      where: { centreId: demo.id },
      create: { centreId: demo.id, ...demo.brand },
      update: demo.brand,
    }),
  )
  await seedCentreSite(client, demo.site, site.deps, site.maps)
  const now = new Date()
  await inCentre(
    client,
    demo.id,
    async (tx) => {
      const centreId = demo.id
      const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
      await clearHoldings(tx, centreId)
      await seedCentreDefaults(tx, centreId, timezone)
      const reception = await seedStaff(tx, centreId)
      await seedPeople(tx, demo)
      await writeSampleCentre(tx, centreId, demo, {
        now,
        reception,
        priceRowIds: rowId,
        merchant: STENA_MERCHANT,
        seal: seedSeal,
        writeBookings: (all, plan) => writeBookings(tx, centreId, all, plannedIds(plan), plannedOrderIdOf, now),
      })
    },
    180_000,
  )
}
