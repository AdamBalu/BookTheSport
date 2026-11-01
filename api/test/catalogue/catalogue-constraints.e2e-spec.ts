import { INestApplication } from '@nestjs/common'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { exclusionViolation } from '../../src/common/exceptions/exclusion-violation'
import { uniqueViolationFields } from '../../src/common/exceptions/unique-violation'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { asApp, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const CATALOGUE_TABLES = [
  'catalogue_activity',
  'catalogue_add_on',
  'catalogue_opening_exception',
  'catalogue_opening_hours',
  'catalogue_opening_schedule',
  'catalogue_resource',
  'catalogue_resource_activity',
  'catalogue_resource_closure',
] as const
/** A partial unique on `lower(name)`: see `expectUniqueViolation`. */
const LOWER_NAME_INDEX = 'lower(name)'

/** The rows a constraint is checked against, written once in `beforeAll` (ids fixed per spec run). */
interface Fixture {
  activityId: string
  resourceId: string
  otherResourceId: string
}

/**
 * Resources-opening-hours design §3: every hand-SQL CHECK, partial unique and exclusion constraint rejects one
 * violating write by name, as the owner (FORCE RLS applies, so inside `app.centre_id`). The RLS shape, `(centre_id, id)`
 * and the composite FKs are the tenancy invariants spec's job.
 */
describe('Catalogue constraints (resources-opening-hours)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let fixture: Fixture
  let n = 0

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    fixture = await inJih(async (tx) => {
      const activity = await tx.activity.create({ data: activityData({ name: 'Fixture' }) })
      const resource = await tx.resource.create({ data: resourceData() })
      const other = await tx.resource.create({ data: resourceData() })
      return { activityId: activity.id, resourceId: resource.id, otherResourceId: other.id }
    })
  })

  afterAll(async () => {
    await app.close()
  })

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const unique = (prefix: string) => `${prefix} ${String(++n)}`

  function activityData(overrides: Partial<Prisma.ActivityUncheckedCreateInput> = {}) {
    return {
      centreId: JIH,
      name: unique('Activity'),
      sortOrder: 0,
      slotMinutes: 30,
      minMinutes: 30,
      maxMinutes: 120,
      offeredMinutes: [60],
      horizonDays: 14,
      ...overrides,
    }
  }

  function resourceData(overrides: Partial<Prisma.ResourceUncheckedCreateInput> = {}) {
    return { centreId: JIH, name: unique('Court'), sortOrder: 0, indoor: true, ...overrides }
  }

  const exceptionData = (overrides: Partial<Prisma.OpeningExceptionUncheckedCreateInput> = {}) => ({
    centreId: JIH,
    kind: 'closed_day' as const,
    dateFrom: new Date('2030-03-02'),
    dateTo: new Date('2030-03-02'),
    reason: 'Zavřeno',
    ...overrides,
  })

  const closureData = (
    startsAt: string,
    endsAt: string,
    overrides: Partial<Prisma.ResourceClosureUncheckedCreateInput> = {},
  ) => ({
    centreId: JIH,
    resourceId: fixture.resourceId,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    reasonKind: 'repair' as const,
    reason: 'Oprava',
    ...overrides,
  })

  /** The write fails, naming `constraint` (CHECK: SQLSTATE 23514). */
  const expectRejected = (write: (tx: OwnerTx) => Promise<unknown>, constraint: string) =>
    expect(inJih(write)).rejects.toThrow(`constraint "${constraint}"`)

  /**
   * The write fails with P2002 on the given columns (`uniqueViolationFields`, as the services map it). An index on
   * `lower(name)` has no column for the expression, and the adapters disagree on it (PGlite parses `lower(name` from the
   * error detail, the pg adapter's catalog lookup drops it), so only its plain columns are asserted.
   */
  async function expectUniqueViolation(
    write: (tx: OwnerTx) => Promise<unknown>,
    columns: string[] | typeof LOWER_NAME_INDEX,
  ) {
    const error: unknown = await inJih(write).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
    expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2002')
    if (columns === LOWER_NAME_INDEX) expect(uniqueViolationFields(error)).toContain('centre_id')
    else expect(uniqueViolationFields(error)).toEqual(columns)
  }

  /** The write fails with SQLSTATE 23P01, and `exclusionViolation` names the constraint. */
  async function expectExclusion(write: (tx: OwnerTx) => Promise<unknown>, constraint: string) {
    const error = await inJih(write).catch((err: unknown) => err)
    expect(exclusionViolation(error)).toBe(constraint)
  }

  describe('CHECK constraints', () => {
    it('catalogue_activity_slot: a slot of 15, 30 or 60 minutes', async () => {
      await expectRejected(
        (tx) =>
          tx.activity.create({
            data: activityData({ slotMinutes: 45, minMinutes: 45, maxMinutes: 90, offeredMinutes: [45] }),
          }),
        'catalogue_activity_slot',
      )
      await inJih((tx) =>
        tx.activity.create({ data: activityData({ slotMinutes: 15, minMinutes: 15, offeredMinutes: [15] }) }),
      )
    })

    it('catalogue_activity_lengths: slot <= min <= max <= 480, multiples of the slot, 1-8 offered lengths', async () => {
      const lengths = 'catalogue_activity_lengths'
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ minMinutes: 150, maxMinutes: 120 }) }),
        lengths,
      )
      await expectRejected((tx) => tx.activity.create({ data: activityData({ maxMinutes: 510 }) }), lengths)
      await expectRejected((tx) => tx.activity.create({ data: activityData({ minMinutes: 45 }) }), lengths)
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ slotMinutes: 60, minMinutes: 30 }) }),
        lengths,
      )
      await expectRejected((tx) => tx.activity.create({ data: activityData({ offeredMinutes: [] }) }), lengths)
      await expectRejected(
        (tx) =>
          tx.activity.create({
            data: activityData({ maxMinutes: 300, offeredMinutes: [30, 60, 90, 120, 150, 180, 210, 240, 270] }),
          }),
        lengths,
      )
      await inJih((tx) => tx.activity.create({ data: activityData({ maxMinutes: 480, offeredMinutes: [30, 480] }) }))
    })

    it('catalogue_activity_horizon: 1-365 days', async () => {
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ horizonDays: 0 }) }),
        'catalogue_activity_horizon',
      )
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ horizonDays: 366 }) }),
        'catalogue_activity_horizon',
      )
      await inJih((tx) => tx.activity.create({ data: activityData({ horizonDays: 365 }) }))
    })

    it('catalogue_activity_pick_mode: the default mode is on (so at least one is)', async () => {
      const pickMode = 'catalogue_activity_pick_mode'
      await expectRejected(
        (tx) =>
          tx.activity.create({ data: activityData({ defaultPickMode: 'time_slots', timeSlotsModeEnabled: false }) }),
        pickMode,
      )
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ calendarModeEnabled: false, timeSlotsModeEnabled: false }) }),
        pickMode,
      )
      await inJih((tx) =>
        tx.activity.create({ data: activityData({ defaultPickMode: 'time_slots', calendarModeEnabled: false }) }),
      )
    })

    it('catalogue_activity_racket_custom: only a custom sport carries the racket mark (sport presets design §4.1)', async () => {
      const racket = 'catalogue_activity_racket_custom'
      await expectRejected(
        (tx) => tx.activity.create({ data: activityData({ sportPreset: 'tennis', customRacket: true }) }),
        racket,
      )
      await expectRejected(
        (tx) =>
          tx.$executeRaw`UPDATE catalogue_activity SET sport_preset = 'bowling', custom_racket = true WHERE id = ${fixture.activityId}::uuid`,
        racket,
      )
      await inJih((tx) => tx.activity.create({ data: activityData({ sportPreset: null, customRacket: true }) }))
      await inJih((tx) => tx.activity.create({ data: activityData({ sportPreset: 'tennis', customRacket: false }) }))
    })

    it('catalogue_resource_surface_name: a name of 1-40 characters, only on the surface other (sport presets design §4.1)', async () => {
      const surfaceName = 'catalogue_resource_surface_name'
      const setRaw = (tx: OwnerTx, surface: string | null, name: string) =>
        tx.$executeRaw`UPDATE catalogue_resource SET surface = ${surface}::court_surface, surface_name = ${name} WHERE id = ${fixture.resourceId}::uuid`
      await expectRejected((tx) => setRaw(tx, 'clay', 'Tartan'), surfaceName)
      await expectRejected((tx) => setRaw(tx, null, 'Tartan'), surfaceName)
      await expectRejected((tx) => setRaw(tx, 'other', ''), surfaceName)
      await expectRejected((tx) => setRaw(tx, 'other', 'x'.repeat(41)), surfaceName)
      await inJih((tx) => tx.resource.create({ data: resourceData({ surface: 'other', surfaceName: 'x'.repeat(40) }) }))
      await inJih((tx) => tx.resource.create({ data: resourceData({ surface: 'other', surfaceName: 'Tartan' }) }))
      await inJih((tx) => tx.resource.create({ data: resourceData({ surface: 'other' }) }))
      await inJih((tx) => tx.resource.create({ data: resourceData({ surface: 'clay' }) }))
      await inJih((tx) => tx.resource.create({ data: resourceData() }))
    })

    it('catalogue_resource_season: both null, or two valid MMDD values (0229 allowed)', async () => {
      const season = 'catalogue_resource_season'
      await expectRejected((tx) => tx.resource.create({ data: resourceData({ seasonStartMmdd: 501 }) }), season)
      await expectRejected((tx) => tx.resource.create({ data: resourceData({ seasonEndMmdd: 930 }) }), season)
      for (const bad of [0, 100, 132, 230, 431, 1301, 1232]) {
        await expectRejected(
          (tx) => tx.resource.create({ data: resourceData({ seasonStartMmdd: bad, seasonEndMmdd: 930 }) }),
          season,
        )
      }
      await expectRejected(
        (tx) => tx.resource.create({ data: resourceData({ seasonStartMmdd: 501, seasonEndMmdd: 1300 }) }),
        season,
      )
      await inJih((tx) => tx.resource.create({ data: resourceData({ seasonStartMmdd: 1001, seasonEndMmdd: 229 }) }))
      await inJih((tx) => tx.resource.create({ data: resourceData({ seasonStartMmdd: 101, seasonEndMmdd: 1231 }) }))
    })

    it('catalogue_add_on_price: 0-10 000 000 minor units', async () => {
      const addOn = (priceMinor: number) => ({
        centreId: JIH,
        activityId: fixture.activityId,
        name: unique('Add-on'),
        priceMinor,
        unit: 'per_booking' as const,
        sortOrder: 0,
      })
      await expectRejected((tx) => tx.addOn.create({ data: addOn(-1) }), 'catalogue_add_on_price')
      await expectRejected((tx) => tx.addOn.create({ data: addOn(10_000_001) }), 'catalogue_add_on_price')
      await inJih((tx) => tx.addOn.createMany({ data: [addOn(0), addOn(10_000_000)] }))
    })

    it('catalogue_opening_hours_range: weekday 1-7 and 0 <= opens < closes <= 1440', async () => {
      const range = 'catalogue_opening_hours_range'
      const schedule = await inJih((tx) =>
        tx.openingSchedule.create({ data: { centreId: JIH, validFrom: new Date('2031-01-01') } }),
      )
      const hours = (weekday: number, opensMinute: number, closesMinute: number) => ({
        centreId: JIH,
        scheduleId: schedule.id,
        weekday,
        opensMinute,
        closesMinute,
      })
      for (const [weekday, opens, closes] of [
        [0, 420, 1320],
        [8, 420, 1320],
        [1, -1, 1320],
        [1, 600, 600],
        [1, 700, 600],
        [1, 420, 1441],
      ] as const) {
        await expectRejected((tx) => tx.openingHours.create({ data: hours(weekday, opens, closes) }), range)
      }
      await inJih((tx) => tx.openingHours.createMany({ data: [hours(1, 0, 1440), hours(7, 1439, 1440)] }))
    })

    it('catalogue_opening_schedule_scope: only a resource version defers to the centre hours', async () => {
      await expectRejected(
        (tx) =>
          tx.openingSchedule.create({
            data: { centreId: JIH, validFrom: new Date('2031-02-01'), usesCentreHours: true },
          }),
        'catalogue_opening_schedule_scope',
      )
      await inJih((tx) =>
        tx.openingSchedule.create({
          data: {
            centreId: JIH,
            resourceId: fixture.resourceId,
            validFrom: new Date('2031-02-01'),
            usesCentreHours: true,
          },
        }),
      )
    })

    it('catalogue_opening_exception_kind: per-kind hours, dates in order, at most 366 days', async () => {
      const kind = 'catalogue_opening_exception_kind'
      const hours = { opensMinute: 480, closesMinute: 1200 }
      const create = (data: Partial<Prisma.OpeningExceptionUncheckedCreateInput>) => (tx: OwnerTx) =>
        tx.openingException.create({
          data: exceptionData({ dateFrom: new Date('2032-01-05'), dateTo: new Date('2032-01-05'), ...data }),
        })
      await expectRejected(create({ kind: 'closed_day', ...hours }), kind)
      await expectRejected(create({ kind: 'changed_hours' }), kind)
      await expectRejected(create({ kind: 'changed_hours', opensMinute: 480 }), kind)
      await expectRejected(create({ kind: 'changed_hours', opensMinute: 1200, closesMinute: 480 }), kind)
      await expectRejected(create({ kind: 'changed_hours', opensMinute: 0, closesMinute: 1441 }), kind)
      await expectRejected(create({ kind: 'public_holiday', resourceId: fixture.resourceId }), kind)
      await expectRejected(create({ dateFrom: new Date('2032-01-06') }), kind)
      await expectRejected(create({ dateFrom: new Date('2032-01-01'), dateTo: new Date('2033-01-02') }), kind)
      await inJih(create({ kind: 'public_holiday' }))
      await inJih(
        create({ kind: 'public_holiday', ...hours, dateFrom: new Date('2032-02-01'), dateTo: new Date('2032-02-01') }),
      )
      await inJih(create({ kind: 'changed_hours', resourceId: fixture.resourceId, ...hours }))
      await inJih(create({ kind: 'closed_day', dateFrom: new Date('2033-01-01'), dateTo: new Date('2034-01-02') }))
    })

    it('catalogue_resource_closure_window: starts before it ends', async () => {
      await expectRejected(
        (tx) => tx.resourceClosure.create({ data: closureData('2032-05-01T10:00Z', '2032-05-01T10:00Z') }),
        'catalogue_resource_closure_window',
      )
    })
  })

  describe('partial unique indexes', () => {
    it('catalogue_activity_name_active_key: one non-archived activity per name, case-insensitive', async () => {
      const name = unique('Squash')
      const first = await inJih((tx) => tx.activity.create({ data: activityData({ name }) }))
      await expectUniqueViolation(
        (tx) => tx.activity.create({ data: activityData({ name: name.toUpperCase() }) }),
        LOWER_NAME_INDEX,
      )
      await inJih((tx) => tx.activity.update({ where: { id: first.id }, data: { archivedAt: new Date() } }))
      await inJih((tx) => tx.activity.create({ data: activityData({ name: name.toUpperCase() }) })) // reusable once archived
      await inCentre(db, SEVER, (tx) => tx.activity.create({ data: activityData({ centreId: SEVER, name }) }))
    })

    it('catalogue_add_on_name_active_key: one non-archived add-on per activity and name', async () => {
      const second = await inJih((tx) => tx.activity.create({ data: activityData() }))
      const addOn = (activityId: string, name: string) => ({
        centreId: JIH,
        activityId,
        name,
        priceMinor: 100,
        unit: 'per_hour' as const,
        sortOrder: 0,
      })
      const first = await inJih((tx) => tx.addOn.create({ data: addOn(fixture.activityId, 'Míče') }))
      await expectUniqueViolation(
        (tx) => tx.addOn.create({ data: addOn(fixture.activityId, 'MÍČE') }),
        LOWER_NAME_INDEX,
      )
      await inJih((tx) => tx.addOn.create({ data: addOn(second.id, 'Míče') }))
      await inJih((tx) => tx.addOn.update({ where: { id: first.id }, data: { archivedAt: new Date() } }))
      await inJih((tx) => tx.addOn.create({ data: addOn(fixture.activityId, 'míče') }))
    })

    it('catalogue_opening_schedule_centre_key and _resource_key: one version per scope and date', async () => {
      const validFrom = new Date('2033-06-01')
      await inJih((tx) => tx.openingSchedule.create({ data: { centreId: JIH, validFrom } }))
      await expectUniqueViolation(
        (tx) => tx.openingSchedule.create({ data: { centreId: JIH, validFrom } }),
        ['centre_id', 'valid_from'],
      )
      const own = { centreId: JIH, resourceId: fixture.resourceId, validFrom }
      await inJih((tx) => tx.openingSchedule.create({ data: own }))
      await expectUniqueViolation(
        (tx) => tx.openingSchedule.create({ data: own }),
        ['centre_id', 'resource_id', 'valid_from'],
      )
      await inJih((tx) => tx.openingSchedule.create({ data: { ...own, resourceId: fixture.otherResourceId } }))
    })
  })

  describe('exclusion constraints', () => {
    it('catalogue_opening_exception_no_overlap: active exceptions of one scope never overlap', async () => {
      const overlap = 'catalogue_opening_exception_no_overlap'
      const range = (dateFrom: string, dateTo: string) => ({ dateFrom: new Date(dateFrom), dateTo: new Date(dateTo) })
      const centre = await inJih((tx) =>
        tx.openingException.create({ data: exceptionData(range('2034-04-10', '2034-04-12')) }),
      )
      await expectExclusion(
        (tx) => tx.openingException.create({ data: exceptionData(range('2034-04-12', '2034-04-14')) }),
        overlap,
      )
      await expectExclusion(
        (tx) => tx.openingException.create({ data: exceptionData(range('2034-04-01', '2034-04-30')) }),
        overlap,
      )
      // Another scope, the day after, or another centre: no conflict.
      await inJih((tx) =>
        tx.openingException.create({
          data: exceptionData({ ...range('2034-04-11', '2034-04-11'), resourceId: fixture.resourceId }),
        }),
      )
      await expectExclusion(
        (tx) =>
          tx.openingException.create({
            data: exceptionData({ ...range('2034-04-11', '2034-04-12'), resourceId: fixture.resourceId }),
          }),
        overlap,
      )
      await inJih((tx) =>
        tx.openingException.create({
          data: exceptionData({ ...range('2034-04-11', '2034-04-11'), resourceId: fixture.otherResourceId }),
        }),
      )
      await inJih((tx) => tx.openingException.create({ data: exceptionData(range('2034-04-13', '2034-04-13')) }))
      await inCentre(db, SEVER, (tx) =>
        tx.openingException.create({ data: exceptionData({ centreId: SEVER, ...range('2034-04-10', '2034-04-12') }) }),
      )
      // A soft-deleted exception frees its dates.
      await inJih((tx) => tx.openingException.softDelete({ id: centre.id }))
      await inJih((tx) => tx.openingException.create({ data: exceptionData(range('2034-04-10', '2034-04-12')) }))
    })

    it('catalogue_resource_closure_no_overlap: active closures of one resource never overlap, [start, end)', async () => {
      const overlap = 'catalogue_resource_closure_no_overlap'
      const first = await inJih((tx) =>
        tx.resourceClosure.create({ data: closureData('2032-06-01T10:00Z', '2032-06-01T12:00Z') }),
      )
      await expectExclusion(
        (tx) => tx.resourceClosure.create({ data: closureData('2032-06-01T11:59Z', '2032-06-01T13:00Z') }),
        overlap,
      )
      await expectExclusion(
        (tx) => tx.resourceClosure.create({ data: closureData('2032-06-01T09:00Z', '2032-06-02T09:00Z') }),
        overlap,
      )
      // Back to back, another resource: no conflict.
      await inJih((tx) => tx.resourceClosure.create({ data: closureData('2032-06-01T12:00Z', '2032-06-01T13:00Z') }))
      await inJih((tx) =>
        tx.resourceClosure.create({
          data: closureData('2032-06-01T10:00Z', '2032-06-01T12:00Z', { resourceId: fixture.otherResourceId }),
        }),
      )
      // A soft-deleted closure frees its window.
      await inJih((tx) => tx.resourceClosure.softDelete({ id: first.id }))
      await inJih((tx) => tx.resourceClosure.create({ data: closureData('2032-06-01T10:00Z', '2032-06-01T12:00Z') }))
    })

    it('exclusionViolation is null for any other error', async () => {
      const check = await inJih((tx) =>
        tx.resourceClosure.create({ data: closureData('2032-07-01T10:00Z', '2032-07-01T10:00Z') }),
      ).catch((err: unknown) => err)
      expect(check).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
      expect(exclusionViolation(check)).toBeNull()
      expect(exclusionViolation(new Error('conflicting key value violates exclusion constraint "x"'))).toBeNull()
      expect(exclusionViolation(null)).toBeNull()
    })
  })

  describe('soft delete (SOFT_DELETE_MODELS)', () => {
    it('hides soft-deleted exceptions and closures from reads, keeps the rows', async () => {
      const closure = await inJih((tx) =>
        tx.resourceClosure.create({ data: closureData('2035-01-01T10:00Z', '2035-01-01T11:00Z') }),
      )
      const exception = await inJih((tx) =>
        tx.openingException.create({
          data: exceptionData({ dateFrom: new Date('2035-01-01'), dateTo: new Date('2035-01-01') }),
        }),
      )
      await inJih(async (tx) => {
        await tx.resourceClosure.softDelete({ id: closure.id })
        await tx.openingException.softDelete({ id: exception.id })
      })
      const visible = await inJih(async (tx) => ({
        closure: await tx.resourceClosure.findUnique({ where: { id: closure.id } }),
        exception: await tx.openingException.findFirst({ where: { id: exception.id } }),
        closures: await tx.resourceClosure.count({ where: { id: closure.id } }),
      }))
      expect(visible).toEqual({ closure: null, exception: null, closures: 0 })
      const [row] = await db.$queryRaw<{ deleted: boolean }[]>`
        SELECT deleted_at IS NOT NULL AS deleted FROM catalogue_resource_closure WHERE id = ${closure.id}::uuid`
      expect(row).toEqual({ deleted: true })
    })
  })

  describe('row level security', () => {
    it('bts_app sees no catalogue row without a centre and only its own centre with one', async () => {
      await seedCatalogue(db)
      const count = (tx: OwnerTx, table: string) =>
        tx.$queryRawUnsafe<{ n: number; foreign: number }[]>(
          `SELECT count(*)::int AS n, count(*) FILTER (WHERE centre_id <> $1::uuid)::int AS foreign FROM ${table}`,
          JIH,
        )
      for (const table of CATALOGUE_TABLES) {
        const [none] = await asApp(db, null, (tx) => count(tx, table))
        const [jih] = await asApp(db, JIH, (tx) => count(tx, table))
        expect({ table, none: none?.n, foreign: jih?.foreign, some: (jih?.n ?? 0) > 0 }).toEqual({
          table,
          none: 0,
          foreign: 0,
          some: true,
        })
      }
    })
  })

  describe('seed (design §9)', () => {
    // A database of its own: the constraint checks above leave extra rows in jih.
    let seedApp: INestApplication
    let seedDb: ExtendedPrismaClient

    beforeAll(async () => {
      seedApp = await createTestApp()
      seedDb = await seedTestCentres(seedApp)
    })

    afterAll(async () => {
      await seedApp.close()
    })

    it('is idempotent: a second run leaves every count unchanged', async () => {
      await seedCatalogue(seedDb)
      const before = await seededCounts(seedDb)
      await seedCatalogue(seedDb)
      expect(await seededCounts(seedDb)).toEqual(before)
      expect(before).toEqual({
        jih: {
          activities: 6,
          resources: 19,
          links: 20,
          addOns: 3,
          schedules: 1,
          hours: 7,
          exceptions: 13,
          closures: 1,
        },
        sever: { activities: 1, resources: 2, links: 2, addOns: 0, schedules: 1, hours: 7, exceptions: 0, closures: 0 },
      })
    })

    it("seeds jih's catalogue: Tenis with 5 courts, Kurt 5 serving two sports, next Wednesday's closure", async () => {
      await seedCatalogue(seedDb)
      const jih = await inCentre(seedDb, JIH, async (tx) => ({
        activities: await tx.activity.findMany({
          where: { centreId: JIH },
          orderBy: { sortOrder: 'asc' },
          select: {
            name: true,
            slotMinutes: true,
            minMinutes: true,
            maxMinutes: true,
            offeredMinutes: true,
            defaultPickMode: true,
          },
        }),
        tenis: await tx.resourceActivity.findMany({
          where: { activityId: CATALOGUE_IDS.activities.tenis },
          orderBy: { resource: { sortOrder: 'asc' } },
          select: { resource: { select: { name: true, surface: true, indoor: true, floodlights: true } } },
        }),
        hriste: await tx.resourceActivity.findMany({
          where: { resourceId: CATALOGUE_IDS.resources.hriste },
          orderBy: { activity: { sortOrder: 'asc' } },
          select: { activity: { select: { name: true } } },
        }),
        closure: await tx.resourceClosure.findUniqueOrThrow({
          where: { id: CATALOGUE_IDS.closures.squashKurt4Floor },
          select: { resourceId: true, startsAt: true, endsAt: true, reasonKind: true, reason: true },
        }),
      }))
      expect(jih.activities).toEqual([
        {
          name: 'Squash',
          slotMinutes: 30,
          minMinutes: 30,
          maxMinutes: 120,
          offeredMinutes: [30, 60, 90, 120],
          defaultPickMode: 'calendar',
        },
        {
          name: 'Badminton',
          slotMinutes: 30,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60, 90, 120],
          defaultPickMode: 'time_slots',
        },
        {
          name: 'Padel',
          slotMinutes: 30,
          minMinutes: 60,
          maxMinutes: 90,
          offeredMinutes: [60, 90],
          defaultPickMode: 'time_slots',
        },
        {
          name: 'Tenis',
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60, 120],
          defaultPickMode: 'calendar',
        },
        {
          name: 'Beach volejbal',
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60, 120],
          defaultPickMode: 'calendar',
        },
        {
          name: 'Nohejbal',
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60, 120],
          defaultPickMode: 'calendar',
        },
      ])
      expect(jih.tenis.map((link) => link.resource)).toEqual([
        { name: 'Kurt 1', surface: 'clay', indoor: false, floodlights: true },
        { name: 'Kurt 2', surface: 'clay', indoor: false, floodlights: true },
        { name: 'Kurt 3', surface: 'carpet', indoor: true, floodlights: false },
        { name: 'Kurt 4', surface: 'concrete', indoor: true, floodlights: false },
        { name: 'Kurt 5', surface: 'concrete', indoor: false, floodlights: false },
      ])
      expect(jih.hriste.map((link) => link.activity.name)).toEqual(['Tenis', 'Nohejbal'])
      const { startsAt, endsAt, ...closure } = jih.closure
      expect(closure).toEqual({
        resourceId: CATALOGUE_IDS.resources.squashKurt4,
        reasonKind: 'repair',
        reason: 'Oprava podlahy',
      })
      // Next Wednesday 15:00–18:00 in Europe/Prague: a Wednesday, in the future, within the coming week.
      const local = (d: Date) =>
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Prague',
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }).format(d)
      expect([local(startsAt), local(endsAt)]).toEqual(['Wed 15:00', 'Wed 18:00'])
      expect(startsAt.getTime()).toBeGreaterThan(Date.now())
      expect(startsAt.getTime() - Date.now()).toBeLessThan(8 * 86_400_000)
    })
  })

  async function seededCounts(client: ExtendedPrismaClient) {
    const perCentre = (centreId: string) =>
      inCentre(client, centreId, async (tx) => ({
        activities: await tx.activity.count({ where: { centreId } }),
        resources: await tx.resource.count({ where: { centreId } }),
        links: await tx.resourceActivity.count({ where: { centreId } }),
        addOns: await tx.addOn.count({ where: { centreId } }),
        schedules: await tx.openingSchedule.count({ where: { centreId } }),
        hours: await tx.openingHours.count({ where: { centreId } }),
        exceptions: await tx.openingException.count({ where: { centreId } }),
        closures: await tx.resourceClosure.count({ where: { centreId } }),
      }))
    return { jih: await perCentre(JIH), sever: await perCentre(SEVER) }
  }
})
