import {
  ChargeUnit,
  CourtSurface,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  Language,
  PriceListStatus,
  PriceUnit,
} from '../../generated/prisma'
import { fromLocalDate, LocalDate } from '../../src/catalogue/availability/local-time'
import { defaultGroupRow } from '../../src/pricing/customer-groups/default-group'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { PEOPLE_IDS } from './people.ids'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/** `9c1c0000-0000-4000-8000-0000000<kind><nn>`: fixed ids, so the seed is idempotent and tests can address the rows. */
const id = (kind: number, n: number): string =>
  `9c1c0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

/**
 * Fixed ids of the seeded groups and price lists (pricing design §8). Default groups have none: the pricing migration
 * backfilled them for the centres that existed, so the seed finds a centre's default group by its join rule.
 */
export const PRICING_IDS = {
  groups: { studenti: id(1, 1), clenove: id(1, 2), vsLiga: id(1, 3), seniori: id(1, 4) },
  priceLists: {
    squash: id(2, 1),
    tenisZima: id(2, 2),
    tenisLeto: id(2, 3),
    tenisHriste: id(2, 4),
    nohejbal: id(2, 5),
    severTennis: id(2, 101),
  },
} as const

const G = PRICING_IDS.groups
const ACT = CATALOGUE_IDS.activities
/** The default group's column in a row's prices. */
const DEFAULT = 'default'
const WEEKDAYS = [1, 2, 3, 4, 5]
const WEEKEND = [6, 7]
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]
/** Minutes of the local day. */
const H = (hour: number): number => hour * 60
/** Whole crowns or euros → minor units. */
const minor = (amount: number): number => Math.round(amount * 100)

interface GroupSeed {
  id: string
  name: string
  joinRule: GroupJoinRule
  validityKind: GroupValidityKind
  validUntilDate: LocalDate | null
}

interface RowSeed {
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  /** Group id (or `DEFAULT`) → amount in minor units; a missing group pays the default price. */
  prices: Record<string, number>
}

interface PriceListSeed {
  id: string
  activityId: string
  name: string
  validFrom: LocalDate
  validTo: LocalDate | null
  vatRateBp: number
  surfaceFilter: CourtSurface | null
  indoorFilter: boolean | null
  rows: RowSeed[]
  surcharges: {
    name: string
    amountMinor: number
    weekdays: number[]
    fromMinute: number
    toMinute: number
    appliesIndoor: boolean | null
    appliesFloodlit: boolean | null
    appliesSurface: CourtSurface | null
  }[]
}

interface MembershipSeed {
  groupId: string
  customerProfileId: string
  source: GroupMembershipSource
  validFrom: LocalDate
  validUntil: LocalDate | null
}

interface PricingSeed {
  centreId: string
  groups: GroupSeed[]
  memberships: MembershipSeed[]
  priceLists: PriceListSeed[]
}

const group = (
  groupId: string,
  name: string,
  joinRule: GroupJoinRule,
  validityKind: GroupValidityKind,
  validUntilDate: LocalDate | null = null,
): GroupSeed => ({ id: groupId, name, joinRule, validityKind, validUntilDate })

const row = (weekdays: number[], [from, to]: [number, number], prices: Record<string, number>): RowSeed => ({
  weekdays,
  publicHoliday: false,
  startMinute: H(from),
  endMinute: H(to),
  prices,
})

/** A list of the default group only, in whole crowns, the jih VAT rate. */
const list = (
  seed: Pick<PriceListSeed, 'id' | 'activityId' | 'name' | 'validFrom' | 'validTo'> &
    Partial<Pick<PriceListSeed, 'surfaceFilter' | 'indoorFilter' | 'surcharges'>>,
  rows: [number[], [number, number], number][],
): PriceListSeed => ({
  vatRateBp: 2100,
  surfaceFilter: null,
  indoorFilter: null,
  surcharges: [],
  ...seed,
  rows: rows.map(([weekdays, band, amount]) => row(weekdays, band, { [DEFAULT]: minor(amount) })),
})

/** The Squash prices per default group / Studenti / Členové, in whole crowns (design §8; null = the default price). */
const squash = (all: number, studenti: number | null, clenove: number) => ({
  [DEFAULT]: minor(all),
  ...(studenti === null ? {} : { [G.studenti]: minor(studenti) }),
  [G.clenove]: minor(clenove),
})

const JIH: PricingSeed = {
  centreId: CENTRE_IDS.jih,
  groups: [
    group(G.studenti, 'Studenti', GroupJoinRule.desk_verified, GroupValidityKind.document),
    // Členové stay manual until passes adds the `membership` join rule (design §8).
    group(G.clenove, 'Členové', GroupJoinRule.manual, GroupValidityKind.permanent),
    group(G.vsLiga, 'VŠ liga', GroupJoinRule.manual, GroupValidityKind.until_date, '2027-06-30'),
    group(G.seniori, 'Senioři 65+', GroupJoinRule.desk_verified, GroupValidityKind.permanent),
  ],
  memberships: [
    {
      groupId: G.studenti,
      customerProfileId: PEOPLE_IDS.jihCustomer,
      source: GroupMembershipSource.desk_verified,
      validFrom: '2026-09-01',
      validUntil: '2027-06-30',
    },
    {
      groupId: G.clenove,
      customerProfileId: PEOPLE_IDS.jihCustomer,
      source: GroupMembershipSource.manual,
      validFrom: '2026-01-01',
      validUntil: null,
    },
    {
      groupId: G.studenti,
      customerProfileId: PEOPLE_IDS.evaSvobodova,
      source: GroupMembershipSource.desk_verified,
      validFrom: '2026-09-01',
      validUntil: '2026-12-31',
    },
  ],
  priceLists: [
    {
      id: PRICING_IDS.priceLists.squash,
      activityId: ACT.squash,
      name: 'Squash 2026/27',
      validFrom: '2026-09-01',
      validTo: '2027-08-31',
      vatRateBp: 2100,
      surfaceFilter: null,
      indoorFilter: null,
      rows: [
        row(WEEKDAYS, [7, 15], squash(300, 220, 240)),
        row(WEEKDAYS, [15, 22], squash(400, null, 320)),
        row(WEEKEND, [8, 22], squash(360, null, 300)),
        { ...row([], [0, 24], squash(400, null, 320)), publicHoliday: true },
      ],
      surcharges: [],
    },
    list(
      {
        id: PRICING_IDS.priceLists.tenisZima,
        activityId: ACT.tenis,
        name: 'Zima kryté 2026/27',
        validFrom: '2026-10-01',
        validTo: '2027-04-30',
        indoorFilter: true,
      },
      [
        [EVERY_DAY, [7, 15], 400],
        [EVERY_DAY, [15, 21], 550],
        [EVERY_DAY, [21, 22], 450],
      ],
    ),
    list(
      {
        id: PRICING_IDS.priceLists.tenisLeto,
        activityId: ACT.tenis,
        name: 'Léto antuka 2027',
        validFrom: '2027-05-01',
        validTo: '2027-09-30',
        surfaceFilter: CourtSurface.clay,
        indoorFilter: false,
        surcharges: [
          {
            name: 'Osvětlení',
            amountMinor: minor(50),
            weekdays: EVERY_DAY,
            fromMinute: H(19),
            toMinute: H(22),
            appliesIndoor: false,
            appliesFloodlit: true,
            appliesSurface: CourtSurface.clay,
          },
        ],
      },
      [
        [WEEKDAYS, [7, 17], 300],
        [WEEKDAYS, [17, 22], 360],
        [WEEKEND, [8, 22], 360],
      ],
    ),
    list(
      {
        id: PRICING_IDS.priceLists.tenisHriste,
        activityId: ACT.tenis,
        name: 'Hřiště tenis',
        validFrom: '2026-09-01',
        validTo: null,
        surfaceFilter: CourtSurface.concrete,
        indoorFilter: false,
      },
      [[EVERY_DAY, [7, 22], 250]],
    ),
    list(
      {
        id: PRICING_IDS.priceLists.nohejbal,
        activityId: ACT.nohejbal,
        name: 'Nohejbal',
        validFrom: '2026-09-01',
        validTo: null,
      },
      [[EVERY_DAY, [7, 22], 200]],
    ),
  ],
}

const SEVER: PricingSeed = {
  centreId: CENTRE_IDS.sever,
  groups: [],
  memberships: [],
  priceLists: [
    {
      ...list(
        {
          id: PRICING_IDS.priceLists.severTennis,
          activityId: ACT.severTennis,
          name: 'Tennis 2026/27',
          validFrom: '2026-09-01',
          validTo: '2027-08-31',
        },
        [
          [WEEKDAYS, [8, 16], 24],
          [WEEKDAYS, [16, 21], 30],
          [WEEKEND, [8, 21], 28],
        ],
      ),
      vatRateBp: 2300,
    },
  ],
}

/** The centre's default group, created through `defaultGroupRow` when it is missing (a centre seeded after the backfill). */
async function seedDefaultGroup(tx: Tx, centreId: string, language: Language): Promise<string> {
  const found = await tx.customerGroup.findFirst({
    where: { centreId, joinRule: GroupJoinRule.automatic },
    select: { id: true },
  })
  if (found) return found.id
  const created = await tx.customerGroup.create({ data: defaultGroupRow(centreId, language), select: { id: true } })
  return created.id
}

/** Eva Svobodová: a desk profile without an account (design §8), with her self person. */
async function seedDeskProfile(tx: Tx): Promise<void> {
  const profileId = PEOPLE_IDS.evaSvobodova
  const contact = { phoneE164: '+420605987654', phoneRaw: '+420 605 987 654', language: Language.cs }
  await tx.customerProfile.upsert({
    where: { id: profileId },
    create: { id: profileId, centreId: CENTRE_IDS.jih, ...contact },
    update: { ...contact, userAccountId: null },
  })
  const name = { firstName: 'Eva', lastName: 'Svobodová' }
  const updated = await tx.person.updateMany({ where: { customerProfileId: profileId, relation: 'self' }, data: name })
  if (updated.count === 0)
    await tx.person.create({ data: { centreId: CENTRE_IDS.jih, customerProfileId: profileId, ...name } })
}

/** Upserts a published list by fixed id and replaces its rows, cells and surcharges. */
async function seedPriceList(tx: Tx, centreId: string, defaultGroupId: string, seed: PriceListSeed): Promise<void> {
  const { rows, surcharges, ...header } = seed
  const values = {
    ...header,
    validFrom: fromLocalDate(seed.validFrom),
    validTo: seed.validTo === null ? null : fromLocalDate(seed.validTo),
    status: PriceListStatus.published,
    unit: PriceUnit.per_hour,
    supersedesId: null,
  }
  await tx.priceList.upsert({ where: { id: seed.id }, create: { centreId, ...values }, update: values })
  await tx.priceCell.deleteMany({ where: { centreId, row: { priceListId: seed.id } } })
  await tx.priceRow.deleteMany({ where: { centreId, priceListId: seed.id } })
  await tx.surcharge.deleteMany({ where: { centreId, priceListId: seed.id } })
  for (const { prices, ...band } of rows) {
    const created = await tx.priceRow.create({
      data: { centreId, priceListId: seed.id, ...band },
      select: { id: true },
    })
    await tx.priceCell.createMany({
      data: Object.entries(prices).map(([groupKey, amountMinor]) => ({
        centreId,
        priceRowId: created.id,
        groupId: groupKey === DEFAULT ? defaultGroupId : groupKey,
        amountMinor,
      })),
    })
  }
  await tx.surcharge.createMany({
    data: surcharges.map((surcharge) => ({ centreId, priceListId: seed.id, unit: ChargeUnit.per_hour, ...surcharge })),
  })
}

async function seedCentrePricing(tx: Tx, seed: PricingSeed, defaultGroupId: string): Promise<void> {
  const { centreId } = seed
  for (const [index, { validUntilDate, ...g }] of seed.groups.entries()) {
    const values = {
      ...g,
      sortOrder: index + 1,
      validUntilDate: validUntilDate === null ? null : fromLocalDate(validUntilDate),
      validUntilMmdd: null,
      validityMonths: null,
      archivedAt: null,
    }
    await tx.customerGroup.upsert({ where: { id: g.id }, create: { centreId, ...values }, update: values })
  }
  for (const { validFrom, validUntil, ...m } of seed.memberships) {
    const values = {
      validFrom: fromLocalDate(validFrom),
      validUntil: validUntil === null ? null : fromLocalDate(validUntil),
      revokedAt: null,
    }
    const found = await tx.customerGroupMembership.findFirst({ where: { centreId, ...m }, select: { id: true } })
    if (found) await tx.customerGroupMembership.update({ where: { id: found.id }, data: values })
    else await tx.customerGroupMembership.create({ data: { centreId, ...m, ...values } })
  }
  for (const priceList of seed.priceLists) await seedPriceList(tx, centreId, defaultGroupId, priceList)
}

/**
 * Idempotent demo pricing (design §8), after the catalogue seed: every seeded centre's default group (through
 * `defaultGroupRow`, as a new centre gets it), jih's four groups with the test customer's and Eva Svobodová's
 * memberships and its Squash, Tenis and Nohejbal lists, sever's Tennis list. Seeded lists are written `published`
 * directly; Badminton, Padel and Beach volejbal stay without a list. Runs as the schema owner with `app.centre_id` set
 * per centre, because FORCE row level security applies to the owner too (ADR-0010).
 *
 * A re-seed fails with 23P01 when someone published a list overlapping a seeded Squash, Tenis or Nohejbal list (same
 * filter) or granted a membership overlapping a seeded one; QE therefore uses Badminton, which the seed leaves unpriced.
 */
export async function seedPricing(client: ExtendedPrismaClient): Promise<void> {
  const seeds: Record<string, PricingSeed | undefined> = { [CENTRE_IDS.jih]: JIH, [CENTRE_IDS.sever]: SEVER }
  for (const centreId of Object.values(CENTRE_IDS)) {
    const { defaultLanguage } = await client.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: { defaultLanguage: true },
    })
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      const defaultGroupId = await seedDefaultGroup(tx, centreId, defaultLanguage)
      if (centreId === CENTRE_IDS.jih) await seedDeskProfile(tx)
      const seed = seeds[centreId]
      if (seed) await seedCentrePricing(tx, seed, defaultGroupId)
    })
  }
}
