import {
  BillingDocumentKind,
  CentreStatus,
  Country,
  Currency,
  FeeKind,
  GroupJoinRule,
  GroupValidityKind,
  Language,
  Prisma,
  RefundTarget,
  TimeUnit,
} from '../../../generated/prisma'
import { defaultBookingRows } from '../../../src/booking/rules/default-booking-rules'
import { ExtendedPrismaClient } from '../../../src/prisma/prisma.client'
import { defaultNumberSeriesRows, localYearOf } from '../../../src/sales/billing/default-number-series'
import { CentreModuleColumns } from '../../../src/tenancy/centre-modules'
import { CatalogueSeed, seedCentreCatalogue } from '../catalogue.seed'
import { DeskProfile, inCentre, seedDeskProfile, Tx } from '../customers.seed'
import { ProfileSeed, seedProfile, TEST_IDENTITIES } from '../identities.seed'
import { closeMails, seedTestGateway, SeriesPlan, STENA_MERCHANT } from '../payments.seed'
import { PriceListSeed, seedDefaultGroup, seedPriceList } from '../pricing.seed'
import { clearHoldings, Context, saleContext } from '../products.seed'
import { resetDeskProfiles } from '../reception.seed'
import { seedCentreSite, SeedDeps, SeedMapRenderer, SiteSeed } from '../site.seed'
import { seedStaff } from '../stena.seed'
import { DemoBookingPlan, seedDemoBookings } from './demo-bookings'

/**
 * `de7000<centre, two digits>-0000-4000-8000-0000000<kind><nnnn>`: a demo centre's fixed ids, apart from every dev seed's.
 * Centres 1–9 keep the ids they had when the number was one digit (`de70000<n>`).
 */
export const demoId =
  (centre: number) =>
  (kind: number, n: number): string =>
    `de7000${String(centre).padStart(2, '0')}-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

interface DemoGroup {
  id: string
  name: string
  joinRule: GroupJoinRule
  validityKind: GroupValidityKind
}

/** The centre's company on its documents, as the public register (ARES) has it. */
interface DemoCompany {
  legalName: string
  ico: string
  dic: string
  addressLines: string[]
  vatPayer: boolean
}

/** A percent fee tier: less than `hours` before the start costs `percent` of the booking. */
interface DemoTier {
  hours: number
  percent: number
}

/** What the centre's admin set on the booking rules and credit screens, as its own site states it. */
interface DemoRules {
  settings: Pick<
    Prisma.CentreSettingsUncheckedUpdateInput,
    | 'lateCancelLimitCount'
    | 'lateCancelPeriodDays'
    | 'lateCancelDepositMinor'
    | 'topUpRuleMode'
    | 'topUpRuleMinor'
    | 'creditTopUpPresetsMinor'
    | 'creditCustomAmountAllowed'
    | 'creditCustomMinMinor'
    | 'creditCustomMaxMinor'
  >
  /** Written once, on a policy with no fee tiers yet: a version is never edited after bookings hang off it. */
  tiers?: { fees: DemoTier[]; noShowPercent: number }
}

export interface DemoCentre {
  id: string
  slug: string
  name: string
  brand: { accentColor: string; secondaryColor: string; tertiaryColor: string | null }
  modules: CentreModuleColumns
  site: SiteSeed
  catalogue: CatalogueSeed
  /** Beside the default group, which every centre has. */
  groups: DemoGroup[]
  priceLists: PriceListSeed[]
  /** MultiSport minutes per card by activity; empty: the provider stays off. */
  multiSport: { activityId: string; minutesPerCard: number }[]
  refundTarget: RefundTarget
  company: DemoCompany
  series: SeriesPlan
  gatewayAccountId: string
  /** test-customer's profile here, so a demo can sign in and book at once. */
  customer: ProfileSeed
  deskProfiles: DeskProfile[]
  /** Products, written after the groups they grant. */
  products?: (tx: Tx) => Promise<void>
  /** Sales and entries, as the desk writes them. */
  holdings?: (ctx: Context) => Promise<void>
  bookings?: DemoBookingPlan
  rules?: DemoRules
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

const BP_PER_PERCENT = 100

/**
 * The demo's booking rules and credit amounts, written as the admin's save writes them. `topUpRuleSince` moves only when
 * the rule turns to `first_booking`, so a rerun keeps the customers it counted as existing.
 */
async function seedRules(tx: Tx, centreId: string, rules: DemoRules, now: Date): Promise<void> {
  const { topUpRuleMode, topUpRuleSince } = await tx.centreSettings.findUniqueOrThrow({
    where: { centreId },
    select: { topUpRuleMode: true, topUpRuleSince: true },
  })
  const firstBooking = rules.settings.topUpRuleMode === 'first_booking' && topUpRuleMode !== 'first_booking'
  await tx.centreSettings.update({
    where: { centreId },
    data: { ...rules.settings, topUpRuleSince: firstBooking ? now : topUpRuleSince },
  })
  if (!rules.tiers) return
  const policy = await tx.cancellationPolicy.findFirstOrThrow({
    where: { centreId, archivedAt: null },
    select: { id: true, tiers: { where: { noShow: false }, select: { id: true } } },
  })
  if (policy.tiers.length > 0) return
  await tx.cancellationTier.createMany({
    data: rules.tiers.fees.map(({ hours, percent }) => ({
      centreId,
      policyId: policy.id,
      beforeStart: hours,
      beforeStartUnit: TimeUnit.hours,
      feeKind: FeeKind.percent,
      feeValue: percent * BP_PER_PERCENT,
    })),
  })
  await tx.cancellationTier.updateMany({
    where: { policyId: policy.id, noShow: true },
    data: { feeKind: FeeKind.percent, feeValue: rules.tiers.noShowPercent * BP_PER_PERCENT },
  })
}

async function seedGroups(tx: Tx, demo: DemoCentre): Promise<void> {
  for (const [index, { id, ...group }] of demo.groups.entries()) {
    const values = { ...group, sortOrder: index + 1, archivedAt: null }
    await tx.customerGroup.upsert({ where: { id }, create: { id, centreId: demo.id, ...values }, update: values })
  }
}

/** The centre's first provider is the MultiSport every centre starts with; on with its coverage, or off. */
async function seedMultiSport(tx: Tx, demo: DemoCentre): Promise<void> {
  const centreId = demo.id
  const { id: providerId } = await tx.benefitProvider.findFirstOrThrow({
    where: { centreId },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  })
  await tx.benefitProvider.update({ where: { id: providerId }, data: { enabled: demo.multiSport.length > 0 } })
  await tx.benefitCoverage.deleteMany({
    where: { centreId, providerId, activityId: { notIn: demo.multiSport.map((m) => m.activityId) } },
  })
  for (const { activityId, minutesPerCard } of demo.multiSport) {
    await tx.benefitCoverage.upsert({
      where: { centreId_providerId_activityId: { centreId, providerId, activityId } },
      create: { centreId, providerId, activityId, minutesPerCard },
      update: { minutesPerCard },
    })
  }
}

async function seedCompany(tx: Tx, demo: DemoCentre): Promise<void> {
  const company = { ...demo.company, country: Country.CZ }
  await tx.centreCompany.upsert({
    where: { centreId: demo.id },
    create: { centreId: demo.id, ...company },
    update: company,
  })
  for (const kind of Object.values(BillingDocumentKind)) {
    await tx.numberSeries.update({
      where: { centreId_kind: { centreId: demo.id, kind } },
      data: { pattern: demo.series[kind].pattern },
    })
  }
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
      const { timezone, defaultLanguage } = await tx.centre.findUniqueOrThrow({
        where: { id: centreId },
        select: { timezone: true, defaultLanguage: true },
      })
      await clearHoldings(tx, centreId)
      await seedCentreDefaults(tx, centreId, timezone)
      const reception = await seedStaff(tx, centreId)
      await seedPeople(tx, demo)
      await seedCentreCatalogue(tx, demo.catalogue, timezone)
      const defaultGroupId = await seedDefaultGroup(tx, centreId, defaultLanguage)
      await seedGroups(tx, demo)
      for (const priceList of demo.priceLists) await seedPriceList(tx, centreId, defaultGroupId, priceList)
      await seedMultiSport(tx, demo)
      await tx.cancellationPolicy.updateMany({
        where: { centreId, archivedAt: null },
        data: { refundTarget: demo.refundTarget },
      })
      if (demo.rules) await seedRules(tx, centreId, demo.rules, now)
      await seedCompany(tx, demo)
      await seedTestGateway(tx, centreId, { id: demo.gatewayAccountId, ...STENA_MERCHANT }, now)
      await demo.products?.(tx)
      const ctx = await saleContext(tx, centreId, { now, reception, series: demo.series })
      await demo.holdings?.(ctx)
      await ctx.issuing.numbers.settle(tx, now, timezone)
      await closeMails(tx, centreId, now, ctx.mails)
      if (demo.bookings) await seedDemoBookings(tx, demo.id, demo.bookings, { now, timezone, currency: Currency.CZK })
    },
    180_000,
  )
}
