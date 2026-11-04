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
import { restoreErasedProfile } from './identities.seed'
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
    padel: id(2, 6),
    badminton: id(2, 7),
    tenisZimaAntuka: id(2, 8),
    severTennis: id(2, 101),
  },
} as const

const G = PRICING_IDS.groups
const ACT = CATALOGUE_IDS.activities
/** The default group's column in a row's prices. */
export const DEFAULT = 'default'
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

export interface RowSeed {
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  /** Group id (or `DEFAULT`) → amount in minor units; a missing group pays the default price. */
  prices: Record<string, number>
}

export interface PriceListSeed {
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
    // Manual here; `products.seed.ts` makes it a membership group once its products exist (passes design §12).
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
        name: 'Kurt 5 tenis',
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

/**
 * What benefit cards need to book for real (benefit-cards plan, T6): at the prices the seeded Padel and Badminton
 * bookings already carry without a list (300 and 320 Kč per hour), so no seeded figure moves. Not in `JIH`: the e2e
 * specs that run `seedPricing` write their own lists on these two sports, and read them as unpriced.
 */
const COVERED_LISTS: readonly PriceListSeed[] = [
  list(
    { id: PRICING_IDS.priceLists.padel, activityId: ACT.padel, name: 'Padel', validFrom: '2026-09-01', validTo: null },
    [[EVERY_DAY, [7, 22], 300]],
  ),
  list(
    {
      id: PRICING_IDS.priceLists.badminton,
      activityId: ACT.badminton,
      name: 'Badminton',
      validFrom: '2026-09-01',
      validTo: null,
    },
    [[EVERY_DAY, [7, 22], 320]],
  ),
]

/**
 * Tenis Kurt 1 and 2 in winter, the seed's other gap: they are open all year (`season: null`) and the reception seed books
 * Kurt 1 every week at this 400 Kč an hour, so a winter price tells that story and a closed season would not. Summer's
 * list starts on 1 May. 21:00–22:00 stays without a row on purpose: it is the one time a visitor can reach "Bez ceny" (the
 * picker's and the desk's unpriced state, booking-picker and reception-new-booking specs). Not in `JIH`: the api specs read
 * these courts as having no list.
 */
const WINTER_CLAY: PriceListSeed = list(
  {
    id: PRICING_IDS.priceLists.tenisZimaAntuka,
    activityId: ACT.tenis,
    name: 'Zima antuka 2026/27',
    validFrom: '2026-10-01',
    validTo: '2027-04-30',
    surfaceFilter: CourtSurface.clay,
    indoorFilter: false,
  },
  [[EVERY_DAY, [7, 21], 400]],
)

/** The centre's default group, created through `defaultGroupRow` when it is missing (a centre seeded after the backfill). */
export async function seedDefaultGroup(tx: Tx, centreId: string, language: Language): Promise<string> {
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
  await restoreErasedProfile(tx, profileId)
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

/** Rows a list can seed: a row's id carries its list's number times ten plus its index. */
const MAX_ROWS_PER_LIST = 9

/** `9c1c0000-0000-4000-8000-00000003<list nn * 10 + index + 1>`: the fixed id of a seeded list's row. */
function rowId(priceListId: string, index: number): string {
  return id(3, Number(priceListId.slice(-4)) * 10 + index + 1)
}

/**
 * What a person published over a seeded list (a replacement ends or archives it, and the seed brings it back) is archived,
 * never deleted: the same activity, filter and dates would refuse the seeded list by `pricing_price_list_no_overlap`.
 */
async function archiveOverlapping(tx: Tx, centreId: string, seed: PriceListSeed): Promise<void> {
  const validFrom = fromLocalDate(seed.validFrom)
  await tx.priceList.updateMany({
    where: {
      centreId,
      id: { not: seed.id },
      activityId: seed.activityId,
      status: PriceListStatus.published,
      surfaceFilter: seed.surfaceFilter,
      indoorFilter: seed.indoorFilter,
      OR: [{ validTo: null }, { validTo: { gte: validFrom } }],
      ...(seed.validTo === null ? {} : { validFrom: { lte: fromLocalDate(seed.validTo) } }),
    },
    data: { status: PriceListStatus.archived },
  })
}

/**
 * Upserts a published list by fixed id and keeps its rows by fixed ids (`rowId`), so order lines can reference a seeded
 * row (`sales_order_line.price_row_id` restricts deletes) and a re-run still succeeds. Cells are upserted by their row
 * and group, surcharges by their list and name (both have serial ids). Only rows, cells and surcharges the seed no
 * longer has are deleted, and a row an order line references is kept as it is.
 */
export async function seedPriceList(
  tx: Tx,
  centreId: string,
  defaultGroupId: string,
  seed: PriceListSeed,
): Promise<void> {
  const { rows, surcharges, ...header } = seed
  if (rows.length > MAX_ROWS_PER_LIST)
    throw new Error(`Seeded list ${seed.id} has more than ${String(MAX_ROWS_PER_LIST)} rows.`)
  const values = {
    ...header,
    validFrom: fromLocalDate(seed.validFrom),
    validTo: seed.validTo === null ? null : fromLocalDate(seed.validTo),
    status: PriceListStatus.published,
    unit: PriceUnit.per_hour,
    supersedesId: null,
  }
  await archiveOverlapping(tx, centreId, seed)
  await tx.priceList.upsert({ where: { id: seed.id }, create: { centreId, ...values }, update: values })
  const seededRows = rows.map((r, index) => ({ ...r, id: rowId(seed.id, index) }))
  const rowIds = seededRows.map((r) => r.id)
  const stale = await tx.priceRow.findMany({
    where: { centreId, priceListId: seed.id, id: { notIn: rowIds }, orderLines: { none: {} } },
    select: { id: true },
  })
  const staleIds = stale.map((r) => r.id)
  await tx.priceCell.deleteMany({ where: { centreId, priceRowId: { in: staleIds } } })
  await tx.priceRow.deleteMany({ where: { centreId, id: { in: staleIds } } })
  for (const { id: priceRowId, prices, ...band } of seededRows) {
    await tx.priceRow.upsert({
      where: { id: priceRowId },
      create: { id: priceRowId, centreId, priceListId: seed.id, ...band },
      update: band,
    })
    const cells = Object.entries(prices).map(([groupKey, amountMinor]) => ({
      groupId: groupKey === DEFAULT ? defaultGroupId : groupKey,
      amountMinor,
    }))
    await tx.priceCell.deleteMany({ where: { centreId, priceRowId, groupId: { notIn: cells.map((c) => c.groupId) } } })
    for (const { groupId, amountMinor } of cells) {
      await tx.priceCell.upsert({
        where: { centreId_priceRowId_groupId: { centreId, priceRowId, groupId } },
        create: { centreId, priceRowId, groupId, amountMinor },
        update: { amountMinor },
      })
    }
  }
  await tx.surcharge.deleteMany({
    where: { centreId, priceListId: seed.id, name: { notIn: surcharges.map((s) => s.name) } },
  })
  for (const surcharge of surcharges) {
    const data = { unit: ChargeUnit.per_hour, publicHoliday: false, ...surcharge }
    const found = await tx.surcharge.findFirst({
      where: { centreId, priceListId: seed.id, name: surcharge.name },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    if (found) await tx.surcharge.update({ where: { id: found.id }, data })
    else await tx.surcharge.create({ data: { centreId, priceListId: seed.id, ...data } })
  }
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
    const found = await tx.customerGroupMembership.findFirst({
      where: { centreId, ...m },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    // A later live row of the same profile and group (a test grant after a revoke) is revoked where it overlaps the
    // seeded window, so restoring the seeded row fits pricing_group_membership_no_overlap again.
    await tx.customerGroupMembership.updateMany({
      where: {
        centreId,
        groupId: m.groupId,
        customerProfileId: m.customerProfileId,
        revokedAt: null,
        ...(found ? { id: { not: found.id } } : {}),
        ...(values.validUntil === null ? {} : { validFrom: { lte: values.validUntil } }),
        OR: [{ validUntil: null }, { validUntil: { gte: values.validFrom } }],
      },
      data: { revokedAt: new Date() },
    })
    if (found) await tx.customerGroupMembership.update({ where: { id: found.id }, data: values })
    else await tx.customerGroupMembership.create({ data: { centreId, ...m, ...values } })
  }
  for (const priceList of seed.priceLists) await seedPriceList(tx, centreId, defaultGroupId, priceList)
}

/**
 * Idempotent demo pricing (design §8), after the catalogue seed: every seeded centre's default group (through
 * `defaultGroupRow`, as a new centre gets it), jih's four groups with the test customer's and Eva Svobodová's
 * memberships and its Squash, Tenis and Nohejbal lists, sever's Tennis list. Seeded lists are written `published`
 * directly; Badminton and Padel get theirs from `seedCoveredSportsPricing`, Beach volejbal stays without one. Runs as the schema owner with `app.centre_id` set
 * per centre, because FORCE row level security applies to the owner too (ADR-0010).
 *
 * A published list overlapping a seeded one with the same filter is archived (`archiveOverlapping`), so a person's
 * replacement never stops a re-seed; QE still uses a sport without a seeded list. A live membership overlapping a seeded
 * one is revoked, so the seeded row can be restored.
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

/**
 * jih's Padel and Badminton lists and the clay courts' winter, for `npm run seed` only, after `seedPricing`. Another
 * published list of either sport (QE's, a hand-made one) is archived first, never deleted: it would refuse the seeded list
 * with 23P01; the winter list archives only what overlaps it (Tenis keeps its other lists).
 */
export async function seedCoveredSportsPricing(client: ExtendedPrismaClient): Promise<void> {
  const centreId = CENTRE_IDS.jih
  const { defaultLanguage } = await client.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { defaultLanguage: true },
  })
  await client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
    const defaultGroupId = await seedDefaultGroup(tx, centreId, defaultLanguage)
    for (const priceList of COVERED_LISTS) {
      await tx.priceList.updateMany({
        where: {
          centreId,
          activityId: priceList.activityId,
          status: PriceListStatus.published,
          id: { not: priceList.id },
        },
        data: { status: PriceListStatus.archived },
      })
      await seedPriceList(tx, centreId, defaultGroupId, priceList)
    }
    await seedPriceList(tx, centreId, defaultGroupId, WINTER_CLAY)
  })
}
