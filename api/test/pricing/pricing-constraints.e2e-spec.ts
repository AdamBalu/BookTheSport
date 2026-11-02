import { INestApplication } from '@nestjs/common'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { asApp, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { constraintAssertions, expectTenantIsolation } from '../utils/constraint.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const PRICING_TABLES = [
  'pricing_customer_group',
  'pricing_group_membership',
  'pricing_price_cell',
  'pricing_price_list',
  'pricing_price_row',
  'pricing_surcharge',
] as const
/** No seeded list prices Badminton (design §8): the overlap checks below never meet a seeded list. */
const BADMINTON = CATALOGUE_IDS.activities.badminton
const PADEL = CATALOGUE_IDS.activities.padel
const STUDENTI = PRICING_IDS.groups.studenti
const CLENOVE = PRICING_IDS.groups.clenove

const day = (date: string): Date => new Date(date)

/**
 * Pricing design §3: every hand-SQL CHECK, partial unique and exclusion constraint rejects one violating write by name,
 * as the owner (FORCE RLS applies, so inside `app.centre_id`); the six tables isolate per centre for `bts_app`; the
 * seed is idempotent and holds the §8 prices. The RLS shape, `(centre_id, id)` and the composite FKs are the tenancy
 * invariants spec's job.
 */
describe('Pricing constraints (pricing)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let n = 0

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const unique = (prefix: string) => `${prefix} ${String(++n)}`

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const groupData = (overrides: Partial<Prisma.CustomerGroupUncheckedCreateInput> = {}) => ({
    centreId: JIH,
    name: unique('Group'),
    sortOrder: 9,
    joinRule: 'manual' as const,
    validityKind: 'permanent' as const,
    ...overrides,
  })

  const listData = (overrides: Partial<Prisma.PriceListUncheckedCreateInput> = {}) => ({
    centreId: JIH,
    activityId: BADMINTON,
    name: unique('List'),
    validFrom: day('2040-01-01'),
    validTo: day('2040-06-30'),
    unit: 'per_hour' as const,
    vatRateBp: 2100,
    ...overrides,
  })

  const membershipData = (overrides: Partial<Prisma.CustomerGroupMembershipUncheckedCreateInput> = {}) => ({
    centreId: JIH,
    groupId: STUDENTI,
    customerProfileId: PEOPLE_IDS.evaSvobodova,
    source: 'manual' as const,
    validFrom: day('2040-01-01'),
    validUntil: day('2040-06-30'),
    ...overrides,
  })

  /** A draft list of Badminton with one row: the parent of row, cell and surcharge checks. */
  async function draftWithRow() {
    return inJih(async (tx) => {
      const list = await tx.priceList.create({ data: listData() })
      const row = await tx.priceRow.create({
        data: { centreId: JIH, priceListId: list.id, weekdays: [1], startMinute: 420, endMinute: 900 },
      })
      return { listId: list.id, rowId: row.id }
    })
  }

  const { expectRejected, expectUniqueViolation, expectExclusion } = constraintAssertions(() => db, JIH)

  describe('CHECK constraints', () => {
    it('pricing_customer_group_validity: each kind exactly its parameter; document only desk-verified; default permanent', async () => {
      const validity = 'pricing_customer_group_validity'
      const create = (overrides: Partial<Prisma.CustomerGroupUncheckedCreateInput>) => (tx: OwnerTx) =>
        tx.customerGroup.create({ data: groupData(overrides) })
      await expectRejected(create({ validityMonths: 12 }), validity)
      await expectRejected(create({ validityKind: 'until_date' }), validity)
      await expectRejected(
        create({ validityKind: 'until_date', validUntilDate: day('2041-06-30'), validityMonths: 1 }),
        validity,
      )
      for (const mmdd of [0, 100, 132, 230, 431, 1301, 1232]) {
        await expectRejected(create({ validityKind: 'yearly', validUntilMmdd: mmdd }), validity)
      }
      await expectRejected(create({ validityKind: 'yearly' }), validity)
      await expectRejected(create({ validityKind: 'months' }), validity) // a NULL parameter must not pass the CHECK
      await expectRejected(create({ validityKind: 'months', validityMonths: 0 }), validity)
      await expectRejected(create({ validityKind: 'months', validityMonths: 61 }), validity)
      await expectRejected(create({ validityKind: 'document' }), validity)
      await expectRejected(
        create({ joinRule: 'desk_verified', validityKind: 'document', validityMonths: 12 }),
        validity,
      )
      await expectRejected(create({ joinRule: 'automatic', validityKind: 'months', validityMonths: 12 }), validity)
      await inJih((tx) =>
        tx.customerGroup.createMany({
          data: [
            groupData({ validityKind: 'until_date', validUntilDate: day('2041-06-30') }),
            groupData({ validityKind: 'yearly', validUntilMmdd: 229 }),
            groupData({ validityKind: 'yearly', validUntilMmdd: 1231 }),
            groupData({ validityKind: 'months', validityMonths: 1 }),
            groupData({ validityKind: 'months', validityMonths: 60 }),
            groupData({ joinRule: 'desk_verified', validityKind: 'document' }),
            groupData({ joinRule: 'desk_verified', validityKind: 'permanent' }),
          ],
        }),
      )
    })

    it('pricing_group_membership_window: validFrom <= validUntil (or open)', async () => {
      const window = 'pricing_group_membership_window'
      await expectRejected(
        (tx) =>
          tx.customerGroupMembership.create({
            data: membershipData({ groupId: CLENOVE, validFrom: day('2041-02-02'), validUntil: day('2041-02-01') }),
          }),
        window,
      )
      await inJih((tx) =>
        tx.customerGroupMembership.createMany({
          data: [
            membershipData({ groupId: CLENOVE, validFrom: day('2041-02-02'), validUntil: day('2041-02-02') }),
            membershipData({ groupId: CLENOVE, validFrom: day('2041-03-01'), validUntil: null }),
          ],
        }),
      )
    })

    it('pricing_price_list_window: validFrom <= validTo (or open-ended)', async () => {
      await expectRejected(
        (tx) => tx.priceList.create({ data: listData({ validFrom: day('2041-05-02'), validTo: day('2041-05-01') }) }),
        'pricing_price_list_window',
      )
      await inJih((tx) =>
        tx.priceList.createMany({
          data: [
            listData({ validFrom: day('2041-05-02'), validTo: day('2041-05-02') }),
            listData({ validFrom: day('2041-05-02'), validTo: null }),
          ],
        }),
      )
    })

    it('pricing_price_list_vat: 0-10 000 basis points', async () => {
      await expectRejected((tx) => tx.priceList.create({ data: listData({ vatRateBp: -1 }) }), 'pricing_price_list_vat')
      await expectRejected(
        (tx) => tx.priceList.create({ data: listData({ vatRateBp: 10_001 }) }),
        'pricing_price_list_vat',
      )
      await inJih((tx) =>
        tx.priceList.createMany({ data: [listData({ vatRateBp: 0 }), listData({ vatRateBp: 10_000 })] }),
      )
    })

    it('pricing_price_row_band: 0 <= start < end <= 1440 in steps of 15; weekdays 1-7; a weekday or the holiday flag', async () => {
      const { listId } = await draftWithRow()
      const band = 'pricing_price_row_band'
      const rowData = (overrides: Partial<Prisma.PriceRowUncheckedCreateInput>) => ({
        centreId: JIH,
        priceListId: listId,
        weekdays: [1, 2, 3, 4, 5],
        startMinute: 420,
        endMinute: 900,
        ...overrides,
      })
      for (const overrides of [
        { startMinute: 900, endMinute: 900 },
        { startMinute: 900, endMinute: 420 },
        { startMinute: -15 },
        { endMinute: 1455 },
        { startMinute: 427 },
        { endMinute: 910 },
        { weekdays: [0, 1] },
        { weekdays: [8] },
        { weekdays: [] },
      ]) {
        await expectRejected((tx) => tx.priceRow.create({ data: rowData(overrides) }), band)
      }
      await inJih((tx) =>
        tx.priceRow.createMany({
          data: [
            rowData({ weekdays: [], publicHoliday: true, startMinute: 0, endMinute: 1440 }),
            rowData({ weekdays: [1, 2, 3, 4, 5, 6, 7], startMinute: 0, endMinute: 15 }),
            rowData({ weekdays: [6, 7], publicHoliday: true, startMinute: 1425, endMinute: 1440 }),
          ],
        }),
      )
    })

    it('pricing_price_cell_amount: 0-10 000 000 minor units', async () => {
      const { rowId } = await draftWithRow()
      const defaultGroupId = await defaultGroupIdOf(db, JIH)
      const cell = (groupId: string, amountMinor: number) => ({
        centreId: JIH,
        priceRowId: rowId,
        groupId,
        amountMinor,
      })
      await expectRejected((tx) => tx.priceCell.create({ data: cell(STUDENTI, -1) }), 'pricing_price_cell_amount')
      await expectRejected(
        (tx) => tx.priceCell.create({ data: cell(STUDENTI, 10_000_001) }),
        'pricing_price_cell_amount',
      )
      await inJih((tx) => tx.priceCell.createMany({ data: [cell(defaultGroupId, 0), cell(STUDENTI, 10_000_000)] }))
    })

    it('pricing_surcharge_amount and pricing_surcharge_window: 0-10 000 000; 0 <= from < to <= 1440; weekdays 1-7, empty only with publicHoliday', async () => {
      const { listId } = await draftWithRow()
      const surcharge = (overrides: Partial<Prisma.SurchargeUncheckedCreateInput>) => ({
        centreId: JIH,
        priceListId: listId,
        name: 'Osvětlení',
        amountMinor: 5000,
        unit: 'per_hour' as const,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        fromMinute: 1140,
        toMinute: 1320,
        ...overrides,
      })
      for (const amountMinor of [-1, 10_000_001]) {
        await expectRejected(
          (tx) => tx.surcharge.create({ data: surcharge({ amountMinor }) }),
          'pricing_surcharge_amount',
        )
      }
      for (const overrides of [
        { fromMinute: 1140, toMinute: 1140 },
        { fromMinute: -1 },
        { toMinute: 1441 },
        { weekdays: [] },
        { weekdays: [8] },
      ]) {
        await expectRejected((tx) => tx.surcharge.create({ data: surcharge(overrides) }), 'pricing_surcharge_window')
      }
      await inJih((tx) =>
        tx.surcharge.createMany({
          data: [
            surcharge({ amountMinor: 0, fromMinute: 0, toMinute: 1440 }),
            surcharge({ amountMinor: 10_000_000, unit: 'per_booking', weekdays: [7] }),
            // A holiday-only surcharge (T4 review): no weekday, the public-holiday flag.
            surcharge({ weekdays: [], publicHoliday: true }),
          ],
        }),
      )
    })
  })

  describe('partial unique indexes', () => {
    it('pricing_customer_group_name_active_key: one non-archived group per name, case-insensitive', async () => {
      const name = unique('Juniori')
      const first = await inJih((tx) => tx.customerGroup.create({ data: groupData({ name }) }))
      await expectUniqueViolation(
        (tx) => tx.customerGroup.create({ data: groupData({ name: name.toUpperCase() }) }),
        ['centre_id'],
        'pricing_customer_group_name_active_key',
      )
      await inJih((tx) => tx.customerGroup.update({ where: { id: first.id }, data: { archivedAt: new Date() } }))
      await inJih((tx) => tx.customerGroup.create({ data: groupData({ name: name.toUpperCase() }) })) // reusable once archived
      await inCentre(db, SEVER, (tx) => tx.customerGroup.create({ data: groupData({ centreId: SEVER, name }) }))
    })

    it('pricing_customer_group_one_default: one automatic group per centre, archived or not', async () => {
      await expectUniqueViolation(
        (tx) => tx.customerGroup.create({ data: groupData({ joinRule: 'automatic' }) }),
        ['centre_id'],
        'pricing_customer_group_one_default',
      )
      await expectUniqueViolation(
        (tx) => tx.customerGroup.create({ data: groupData({ joinRule: 'automatic', archivedAt: new Date() }) }),
        ['centre_id'],
        'pricing_customer_group_one_default',
      )
    })

    it('pricing_price_list_one_draft_per_source: one open draft superseding a list', async () => {
      const source = await inJih((tx) =>
        tx.priceList.create({
          data: listData({ activityId: PADEL, status: 'published', validFrom: day('2042-01-01'), validTo: null }),
        }),
      )
      await inJih((tx) => tx.priceList.create({ data: listData({ activityId: PADEL, supersedesId: source.id }) }))
      await expectUniqueViolation(
        (tx) => tx.priceList.create({ data: listData({ activityId: PADEL, supersedesId: source.id }) }),
        ['centre_id', 'supersedes_id'],
      )
      // An archived or published successor and drafts without a source never conflict.
      await inJih((tx) =>
        tx.priceList.createMany({
          data: [
            listData({ activityId: PADEL, supersedesId: source.id, status: 'archived' }),
            listData({ activityId: PADEL }),
            listData({ activityId: PADEL }),
          ],
        }),
      )
    })
  })

  describe('exclusion constraints', () => {
    it('pricing_price_list_no_overlap: published lists of one activity and filter never overlap', async () => {
      const overlap = 'pricing_price_list_no_overlap'
      const published = (overrides: Partial<Prisma.PriceListUncheckedCreateInput>) =>
        listData({ status: 'published', ...overrides })
      const first = await inJih((tx) => tx.priceList.create({ data: published({}) }))
      await expectExclusion(
        (tx) => tx.priceList.create({ data: published({ validFrom: day('2040-06-30'), validTo: null }) }),
        overlap,
      )
      await expectExclusion(
        (tx) => tx.priceList.create({ data: published({ validFrom: day('2039-01-01'), validTo: day('2040-01-01') }) }),
        overlap,
      )
      // Another filter, the next day, a draft, an archived list, another activity or centre: no conflict.
      const clay = await inJih((tx) => tx.priceList.create({ data: published({ surfaceFilter: 'clay' }) }))
      await expectExclusion((tx) => tx.priceList.create({ data: published({ surfaceFilter: 'clay' }) }), overlap)
      await inJih((tx) =>
        tx.priceList.createMany({
          data: [
            published({ surfaceFilter: 'other' }),
            published({ indoorFilter: true }),
            published({ indoorFilter: false }),
            published({ surfaceFilter: 'clay', indoorFilter: false }),
            published({ validFrom: day('2040-07-01'), validTo: null }),
            listData(),
            listData({ status: 'archived' }),
            published({ activityId: PADEL }),
          ],
        }),
      )
      await expectExclusion((tx) => tx.priceList.create({ data: published({ indoorFilter: false }) }), overlap)
      await inCentre(db, SEVER, (tx) =>
        tx.priceList.create({
          data: published({
            centreId: SEVER,
            activityId: CATALOGUE_IDS.activities.severTennis,
            validFrom: day('2040-01-01'),
          }),
        }),
      )
      // Archiving a published list frees its dates.
      await inJih((tx) => tx.priceList.update({ where: { id: first.id }, data: { status: 'archived' } }))
      await inJih((tx) => tx.priceList.update({ where: { id: clay.id }, data: { status: 'archived' } }))
      await inJih((tx) => tx.priceList.create({ data: published({ validTo: day('2040-03-31') }) }))
      await inJih((tx) => tx.priceList.create({ data: published({ surfaceFilter: 'clay' }) }))
    })

    it('pricing_group_membership_no_overlap: non-revoked memberships of one profile and group never overlap', async () => {
      const overlap = 'pricing_group_membership_no_overlap'
      const first = await inJih((tx) => tx.customerGroupMembership.create({ data: membershipData() }))
      await expectExclusion(
        (tx) =>
          tx.customerGroupMembership.create({
            data: membershipData({ validFrom: day('2040-06-30'), validUntil: null }),
          }),
        overlap,
      )
      // The next day, another group or profile: no conflict.
      await inJih((tx) =>
        tx.customerGroupMembership.createMany({
          data: [
            membershipData({ validFrom: day('2040-07-01'), validUntil: day('2040-12-31') }),
            membershipData({ groupId: CLENOVE }),
            membershipData({ customerProfileId: PEOPLE_IDS.jihCustomer }),
          ],
        }),
      )
      // A revoked membership frees its dates.
      await inJih((tx) =>
        tx.customerGroupMembership.update({ where: { id: first.id }, data: { revokedAt: new Date() } }),
      )
      await inJih((tx) => tx.customerGroupMembership.create({ data: membershipData() }))
    })
  })

  describe('row level security', () => {
    it('bts_app sees no pricing row without a centre and only its own centre with one', async () => {
      await expectTenantIsolation(db, JIH, PRICING_TABLES)
    })

    it('bts_app cannot write a row of another centre than its own', async () => {
      await expect(
        asApp(db, JIH, (tx) => tx.customerGroup.create({ data: groupData({ centreId: SEVER }) })),
      ).rejects.toThrow(/row-level security policy/)
    })
  })

  describe('seed (design §8)', () => {
    // A database of its own: the constraint checks above leave extra rows in jih.
    let seedApp: INestApplication
    let seedDb: ExtendedPrismaClient

    beforeAll(async () => {
      seedApp = await createTestApp()
      seedDb = await seedTestCentres(seedApp)
      await seedIdentities(seedDb)
      await seedCatalogue(seedDb)
    })

    afterAll(async () => {
      await seedApp.close()
    })

    const inJihSeed = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(seedDb, JIH, fn)

    it('is idempotent: a second run leaves every count unchanged', async () => {
      await seedPricing(seedDb)
      const before = await seededCounts(seedDb)
      await seedPricing(seedDb)
      expect(await seededCounts(seedDb)).toEqual(before)
      expect(before).toEqual({
        jih: { groups: 5, defaults: 1, memberships: 3, lists: 5, rows: 12, cells: 17, surcharges: 1 },
        sever: { groups: 1, defaults: 1, memberships: 0, lists: 1, rows: 3, cells: 3, surcharges: 0 },
        skript: { groups: 1, defaults: 1, memberships: 0, lists: 0, rows: 0, cells: 0, surcharges: 0 },
        zapad: { groups: 1, defaults: 1, memberships: 0, lists: 0, rows: 0, cells: 0, surcharges: 0 },
        vychod: { groups: 1, defaults: 1, memberships: 0, lists: 0, rows: 0, cells: 0, surcharges: 0 },
        stena: { groups: 1, defaults: 1, memberships: 0, lists: 0, rows: 0, cells: 0, surcharges: 0 },
      })
    })

    it('keeps its rows by fixed ids, so a re-run succeeds while an order line references one, and drops a stale row', async () => {
      await seedPricing(seedDb)
      const squash = PRICING_IDS.priceLists.squash
      const rowIds = () =>
        inJihSeed(async (tx) =>
          (await tx.priceRow.findMany({ where: { centreId: JIH }, select: { id: true }, orderBy: { id: 'asc' } })).map(
            (r) => r.id,
          ),
        )
      const before = { counts: await seededCounts(seedDb), rowIds: await rowIds() }
      const [referenced] = before.rowIds
      const order = await inJihSeed(async (tx) => {
        const created = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
          select: { id: true },
        })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: created.id,
            priceListId: squash,
            priceRowId: referenced,
            kind: 'court_time',
            quantity: 60,
            unitPriceMinor: 30_000,
            amountMinor: 30_000,
            vatRateBp: 2100,
          },
        })
        // A row the seed does not have (as an earlier seed's random ids): the re-run deletes it with its cell.
        const stale = await tx.priceRow.create({
          data: { centreId: JIH, priceListId: squash, weekdays: [1], startMinute: 0, endMinute: 60 },
          select: { id: true },
        })
        await tx.priceCell.create({
          data: { centreId: JIH, priceRowId: stale.id, groupId: STUDENTI, amountMinor: 100 },
        })
        return created
      })
      await seedPricing(seedDb)
      expect({ counts: await seededCounts(seedDb), rowIds: await rowIds() }).toEqual(before)
      expect(before.rowIds.every((rowId) => rowId.startsWith('9c1c0000-0000-4000-8000-00000003'))).toBe(true)
      await inJihSeed(async (tx) => {
        await tx.orderLine.deleteMany({ where: { centreId: JIH, orderId: order.id } })
        await tx.order.delete({ where: { id: order.id } })
      })
    })

    it('names each default group by the centre language and keeps it across runs', async () => {
      await seedPricing(seedDb)
      const defaults = async () =>
        Object.fromEntries(
          await Promise.all(
            Object.entries(CENTRE_IDS).map(async ([slug, centreId]) => [
              slug,
              await inCentre(seedDb, centreId, (tx) =>
                tx.customerGroup.findFirstOrThrow({
                  where: { centreId, joinRule: 'automatic' },
                  select: { id: true, name: true, sortOrder: true, validityKind: true, archivedAt: true },
                }),
              ),
            ]),
          ),
        )
      const before = await defaults()
      await seedPricing(seedDb)
      expect(await defaults()).toEqual(before)
      const shape = (name: string) => ({
        id: expect.any(String),
        name,
        sortOrder: 0,
        validityKind: 'permanent',
        archivedAt: null,
      })
      expect(before).toEqual({
        jih: shape('Všichni'),
        sever: shape('Everyone'),
        skript: shape('Všichni'),
        zapad: shape('Všichni'),
        vychod: shape('Všichni'),
        stena: shape('Všichni'),
      })
    })

    it("seeds jih's groups, memberships and the Squash list with its bands and group cells", async () => {
      await seedPricing(seedDb)
      const defaultGroupId = await defaultGroupIdOf(seedDb, JIH)
      const jih = await inCentre(seedDb, JIH, async (tx) => ({
        groups: await tx.customerGroup.findMany({
          where: { centreId: JIH },
          orderBy: { sortOrder: 'asc' },
          select: { name: true, joinRule: true, validityKind: true, validUntilDate: true },
        }),
        memberships: await tx.customerGroupMembership.findMany({
          where: { centreId: JIH },
          orderBy: [{ customerProfileId: 'asc' }, { groupId: 'asc' }],
          select: { groupId: true, customerProfileId: true, source: true, validFrom: true, validUntil: true },
        }),
        eva: await tx.person.findFirstOrThrow({
          where: { customerProfileId: PEOPLE_IDS.evaSvobodova },
          select: { firstName: true, lastName: true, relation: true, profile: { select: { userAccountId: true } } },
        }),
        squash: await tx.priceList.findUniqueOrThrow({
          where: { id: PRICING_IDS.priceLists.squash },
          select: {
            activityId: true,
            name: true,
            status: true,
            validFrom: true,
            validTo: true,
            unit: true,
            vatRateBp: true,
            surfaceFilter: true,
            indoorFilter: true,
            rows: {
              orderBy: [{ publicHoliday: 'asc' }, { startMinute: 'asc' }],
              select: {
                weekdays: true,
                publicHoliday: true,
                startMinute: true,
                endMinute: true,
                cells: { orderBy: { amountMinor: 'desc' }, select: { groupId: true, amountMinor: true } },
              },
            },
          },
        }),
        leto: await tx.surcharge.findMany({
          where: { priceListId: PRICING_IDS.priceLists.tenisLeto },
          select: {
            name: true,
            amountMinor: true,
            unit: true,
            weekdays: true,
            fromMinute: true,
            toMinute: true,
            appliesIndoor: true,
            appliesFloodlit: true,
            appliesSurface: true,
          },
        }),
        filters: await tx.priceList.findMany({
          where: { centreId: JIH },
          orderBy: { name: 'asc' },
          select: {
            name: true,
            activityId: true,
            validFrom: true,
            validTo: true,
            surfaceFilter: true,
            indoorFilter: true,
          },
        }),
      }))
      expect(jih.groups).toEqual([
        { name: 'Všichni', joinRule: 'automatic', validityKind: 'permanent', validUntilDate: null },
        { name: 'Studenti', joinRule: 'desk_verified', validityKind: 'document', validUntilDate: null },
        { name: 'Členové', joinRule: 'manual', validityKind: 'permanent', validUntilDate: null },
        { name: 'VŠ liga', joinRule: 'manual', validityKind: 'until_date', validUntilDate: day('2027-06-30') },
        { name: 'Senioři 65+', joinRule: 'desk_verified', validityKind: 'permanent', validUntilDate: null },
      ])
      const membership = (
        groupId: string,
        customerProfileId: string,
        source: string,
        from: string,
        until: string | null,
      ) => ({
        groupId,
        customerProfileId,
        source,
        validFrom: day(from),
        validUntil: until === null ? null : day(until),
      })
      expect(jih.memberships).toEqual([
        membership(STUDENTI, PEOPLE_IDS.jihCustomer, 'desk_verified', '2026-09-01', '2027-06-30'),
        membership(CLENOVE, PEOPLE_IDS.jihCustomer, 'manual', '2026-01-01', null),
        membership(STUDENTI, PEOPLE_IDS.evaSvobodova, 'desk_verified', '2026-09-01', '2026-12-31'),
      ])
      expect(jih.eva).toEqual({
        firstName: 'Eva',
        lastName: 'Svobodová',
        relation: 'self',
        profile: { userAccountId: null },
      })
      const cells = (all: number, clenove: number, studenti?: number) => [
        { groupId: defaultGroupId, amountMinor: all },
        { groupId: CLENOVE, amountMinor: clenove },
        ...(studenti === undefined ? [] : [{ groupId: STUDENTI, amountMinor: studenti }]),
      ]
      expect(jih.squash).toEqual({
        activityId: CATALOGUE_IDS.activities.squash,
        name: 'Squash 2026/27',
        status: 'published',
        validFrom: day('2026-09-01'),
        validTo: day('2027-08-31'),
        unit: 'per_hour',
        vatRateBp: 2100,
        surfaceFilter: null,
        indoorFilter: null,
        rows: [
          {
            weekdays: [1, 2, 3, 4, 5],
            publicHoliday: false,
            startMinute: 420,
            endMinute: 900,
            cells: cells(30000, 24000, 22000),
          },
          { weekdays: [6, 7], publicHoliday: false, startMinute: 480, endMinute: 1320, cells: cells(36000, 30000) },
          {
            weekdays: [1, 2, 3, 4, 5],
            publicHoliday: false,
            startMinute: 900,
            endMinute: 1320,
            cells: cells(40000, 32000),
          },
          { weekdays: [], publicHoliday: true, startMinute: 0, endMinute: 1440, cells: cells(40000, 32000) },
        ],
      })
      expect(jih.leto).toEqual([
        {
          name: 'Osvětlení',
          amountMinor: 5000,
          unit: 'per_hour',
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          fromMinute: 1140,
          toMinute: 1320,
          appliesIndoor: false,
          appliesFloodlit: true,
          appliesSurface: 'clay',
        },
      ])
      const { tenis, nohejbal } = CATALOGUE_IDS.activities
      expect(jih.filters).toEqual([
        {
          name: 'Kurt 5 tenis',
          activityId: tenis,
          validFrom: day('2026-09-01'),
          validTo: null,
          surfaceFilter: 'concrete',
          indoorFilter: false,
        },
        {
          name: 'Léto antuka 2027',
          activityId: tenis,
          validFrom: day('2027-05-01'),
          validTo: day('2027-09-30'),
          surfaceFilter: 'clay',
          indoorFilter: false,
        },
        {
          name: 'Nohejbal',
          activityId: nohejbal,
          validFrom: day('2026-09-01'),
          validTo: null,
          surfaceFilter: null,
          indoorFilter: null,
        },
        {
          name: 'Squash 2026/27',
          activityId: CATALOGUE_IDS.activities.squash,
          validFrom: day('2026-09-01'),
          validTo: day('2027-08-31'),
          surfaceFilter: null,
          indoorFilter: null,
        },
        {
          name: 'Zima kryté 2026/27',
          activityId: tenis,
          validFrom: day('2026-10-01'),
          validTo: day('2027-04-30'),
          surfaceFilter: null,
          indoorFilter: true,
        },
      ])
    })

    it("seeds sever's Tennis list in EUR cents at 23 % VAT", async () => {
      await seedPricing(seedDb)
      const defaultGroupId = await defaultGroupIdOf(seedDb, SEVER)
      const tennis = await inCentre(seedDb, SEVER, (tx) =>
        tx.priceList.findUniqueOrThrow({
          where: { id: PRICING_IDS.priceLists.severTennis },
          select: {
            name: true,
            vatRateBp: true,
            rows: {
              orderBy: [{ startMinute: 'asc' }, { endMinute: 'asc' }],
              select: {
                weekdays: true,
                startMinute: true,
                endMinute: true,
                cells: { select: { groupId: true, amountMinor: true } },
              },
            },
          },
        }),
      )
      const cell = (amountMinor: number) => [{ groupId: defaultGroupId, amountMinor }]
      expect(tennis).toEqual({
        name: 'Tennis 2026/27',
        vatRateBp: 2300,
        rows: [
          { weekdays: [1, 2, 3, 4, 5], startMinute: 480, endMinute: 960, cells: cell(2400) },
          { weekdays: [6, 7], startMinute: 480, endMinute: 1260, cells: cell(2800) },
          { weekdays: [1, 2, 3, 4, 5], startMinute: 960, endMinute: 1260, cells: cell(3000) },
        ],
      })
    })

    it('restores a revoked seeded membership by revoking a later live one that overlaps it', async () => {
      await seedPricing(seedDb)
      const jana = { centreId: JIH, groupId: STUDENTI, customerProfileId: PEOPLE_IDS.jihCustomer }
      const memberships = () =>
        inJihSeed((tx) =>
          tx.customerGroupMembership.findMany({
            where: jana,
            orderBy: { id: 'asc' },
            select: { id: true, validFrom: true, validUntil: true, revokedAt: true },
          }),
        )
      const [seeded] = await memberships()
      if (!seeded) throw new Error('The pricing seed did not create Jana’s Studenti membership.')
      // A test run: revoke the seeded row, grant a newer one overlapping it and one after it.
      const { overlapping, after } = await inJihSeed(async (tx) => {
        await tx.customerGroupMembership.update({ where: { id: seeded.id }, data: { revokedAt: new Date() } })
        const grant = (validFrom: string, validUntil: string | null) =>
          tx.customerGroupMembership.create({
            data: {
              ...jana,
              source: 'desk_verified',
              validFrom: day(validFrom),
              validUntil: validUntil === null ? null : day(validUntil),
            },
            select: { id: true },
          })
        return { overlapping: await grant('2026-10-30', '2027-10-29'), after: await grant('2027-11-01', null) }
      })
      await seedPricing(seedDb)
      expect(await memberships()).toEqual([
        { id: seeded.id, validFrom: day('2026-09-01'), validUntil: day('2027-06-30'), revokedAt: null },
        {
          id: overlapping.id,
          validFrom: day('2026-10-30'),
          validUntil: day('2027-10-29'),
          revokedAt: expect.any(Date),
        },
        { id: after.id, validFrom: day('2027-11-01'), validUntil: null, revokedAt: null },
      ])
    })
  })

  async function seededCounts(client: ExtendedPrismaClient) {
    const perCentre = (centreId: string) =>
      inCentre(client, centreId, async (tx) => ({
        groups: await tx.customerGroup.count({ where: { centreId } }),
        defaults: await tx.customerGroup.count({ where: { centreId, joinRule: 'automatic' } }),
        memberships: await tx.customerGroupMembership.count({ where: { centreId } }),
        lists: await tx.priceList.count({ where: { centreId } }),
        rows: await tx.priceRow.count({ where: { centreId } }),
        cells: await tx.priceCell.count({ where: { centreId } }),
        surcharges: await tx.surcharge.count({ where: { centreId } }),
      }))
    return {
      jih: await perCentre(JIH),
      sever: await perCentre(SEVER),
      skript: await perCentre(CENTRE_IDS.skript),
      zapad: await perCentre(CENTRE_IDS.zapad),
      vychod: await perCentre(CENTRE_IDS.vychod),
      stena: await perCentre(CENTRE_IDS.stena),
    }
  }
})
