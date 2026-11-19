import {
  Country,
  FeeKind,
  GroupJoinRule,
  GroupValidityKind,
  Prisma,
  RefundTarget,
  TimeUnit,
} from '../../../../generated/prisma'
import { CentreModuleColumns } from '../../../tenancy/centre-modules'
import { closeMails, SealSecret, seedCompanyAndSeries, seedTestGateway, SeriesPlan } from './sample-billing'
import { BookingRows } from './sample-bookings'
import { CatalogueSeed, seedCentreCatalogue } from './sample-catalogue'
import { DeskProfile } from './sample-customers'
import { plannedBookings, SampleBookingPlan } from './sample-demand'
import { PriceListSeed, PriceRowIds, seedDefaultGroup, seedPriceList } from './sample-pricing'
import { Context, saleContext } from './sample-sales'
import { SampleTx as Tx } from './sample-tx'

interface SampleGroup {
  id: string
  name: string
  joinRule: GroupJoinRule
  validityKind: GroupValidityKind
}

/** The centre's company on its documents, as the public register (ARES) has it. */
interface SampleCompany {
  legalName: string
  ico: string
  dic: string
  addressLines: string[]
  vatPayer: boolean
}

/** A percent fee tier: less than `hours` before the start costs `percent` of the booking. */
interface SampleTier {
  hours: number
  percent: number
}

/** What the centre's admin set on the booking rules and credit screens, as its own site states it. */
interface SampleRules {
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
  tiers?: { fees: SampleTier[]; noShowPercent: number }
}

/**
 * What a centre's admin would set up, written by `writeSampleCentre` into a centre that has what every new centre has.
 * The demo seed adds the centre row, its look and test-customer; a trial's centre comes from the platform.
 */
export interface SampleCentre {
  /** The centre row's flags: written with the row, by the seed or the platform, since the tenant role cannot. */
  modules: CentreModuleColumns
  catalogue: CatalogueSeed
  /** Beside the default group, which every centre has. */
  groups: SampleGroup[]
  priceLists: PriceListSeed[]
  /** MultiSport minutes per card by activity; empty: the provider stays off. */
  multiSport: { activityId: string; minutesPerCard: number }[]
  refundTarget: RefundTarget
  company: SampleCompany
  series: SeriesPlan
  gatewayAccountId: string
  deskProfiles: DeskProfile[]
  /** Products, written after the groups they grant. */
  products?: (tx: Tx) => Promise<void>
  /** Sales and entries, as the desk writes them. */
  holdings?: (ctx: Context) => Promise<void>
  bookings?: SampleBookingPlan
  rules?: SampleRules
}

const BP_PER_PERCENT = 100

/**
 * The demo's booking rules and credit amounts, written as the admin's save writes them. `topUpRuleSince` moves only when
 * the rule turns to `first_booking`, so a rerun keeps the customers it counted as existing.
 */
async function seedRules(tx: Tx, centreId: string, rules: SampleRules, now: Date): Promise<void> {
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

async function seedGroups(tx: Tx, centreId: string, sample: SampleCentre): Promise<void> {
  for (const [index, { id, ...group }] of sample.groups.entries()) {
    const values = { ...group, sortOrder: index + 1, archivedAt: null }
    await tx.customerGroup.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  }
}

/** The centre's first provider is the MultiSport every centre starts with; on with its coverage, or off. */
async function seedMultiSport(tx: Tx, centreId: string, sample: SampleCentre): Promise<void> {
  const { id: providerId } = await tx.benefitProvider.findFirstOrThrow({
    where: { centreId },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  })
  await tx.benefitProvider.update({ where: { id: providerId }, data: { enabled: sample.multiSport.length > 0 } })
  await tx.benefitCoverage.deleteMany({
    where: { centreId, providerId, activityId: { notIn: sample.multiSport.map((m) => m.activityId) } },
  })
  for (const { activityId, minutesPerCard } of sample.multiSport) {
    await tx.benefitCoverage.upsert({
      where: { centreId_providerId_activityId: { centreId, providerId, activityId } },
      create: { centreId, providerId, activityId, minutesPerCard },
      update: { minutesPerCard },
    })
  }
}

/** How one run writes a sample: who books at the desk, the gateway's merchant and seal, and where the bookings go. */
export interface SampleRun {
  now: Date
  reception: Context['reception']
  priceRowIds: PriceRowIds
  merchant: { merchantId: string; secret: string }
  seal: SealSecret
  /** The seed writes over its last run (`writeBookings`); a trial inserts into a fresh centre (`insertBookings`). */
  writeBookings: (all: readonly BookingRows[], plan: SampleBookingPlan) => Promise<void>
}

/**
 * Writes what the centre's admin would set up, into a centre that has what every new centre has (its default group,
 * booking rules, MultiSport provider and number series), with its staff and customers already written: the catalogue,
 * groups and price lists, MultiSport, the refund target and rules, the company and its series, a test gateway, the
 * products, and the sales and bookings the desk would have made around `run.now`.
 */
export async function writeSampleCentre(tx: Tx, centreId: string, sample: SampleCentre, run: SampleRun): Promise<void> {
  const { now, reception } = run
  const { timezone, defaultLanguage, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, defaultLanguage: true, currency: true },
  })
  await seedCentreCatalogue(tx, sample.catalogue, timezone, now)
  const defaultGroupId = await seedDefaultGroup(tx, centreId, defaultLanguage)
  await seedGroups(tx, centreId, sample)
  for (const priceList of sample.priceLists) {
    await seedPriceList(tx, centreId, defaultGroupId, priceList, run.priceRowIds)
  }
  await seedMultiSport(tx, centreId, sample)
  await tx.cancellationPolicy.updateMany({
    where: { centreId, archivedAt: null },
    data: { refundTarget: sample.refundTarget },
  })
  if (sample.rules) await seedRules(tx, centreId, sample.rules, now)
  await seedCompanyAndSeries(tx, centreId, { ...sample.company, country: Country.CZ }, sample.series)
  await seedTestGateway(tx, centreId, { id: sample.gatewayAccountId, ...run.merchant }, now, run.seal)
  await sample.products?.(tx)
  const ctx = await saleContext(tx, centreId, { now, reception, series: sample.series })
  await sample.holdings?.(ctx)
  await ctx.issuing.numbers.settle(tx, now, timezone)
  await closeMails(tx, centreId, now, ctx.mails)
  if (sample.bookings) {
    const all = await plannedBookings(tx, centreId, sample.bookings, { now, timezone, currency }, reception)
    await run.writeBookings(all, sample.bookings)
  }
}
