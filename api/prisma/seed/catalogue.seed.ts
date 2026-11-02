import {
  BookingPickMode,
  ChargeUnit,
  ClosureReasonKind,
  CourtSurface,
  OpeningExceptionKind,
  SportPreset,
} from '../../generated/prisma'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  todayIn,
  weekdayOf,
} from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS } from './centres.seed'

type Tx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

/** `ca7a0000-0000-4000-8000-0000000<kind><nn>`: fixed ids, so the seed is idempotent and tests can address the rows. */
const id = (kind: number, n: number): string =>
  `ca7a0000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

/** Fixed ids of the seeded catalogue (design §9). */
export const CATALOGUE_IDS = {
  activities: {
    squash: id(1, 1),
    badminton: id(1, 2),
    padel: id(1, 3),
    tenis: id(1, 4),
    beach: id(1, 5),
    nohejbal: id(1, 6),
    severTennis: id(1, 101),
    vychodBowling: id(1, 201),
    vychodMinigolf: id(1, 202),
  },
  resources: {
    squashKurt4: id(2, 4),
    hriste: id(2, 19),
    severCourt1: id(2, 101),
  },
  addOns: { squashRacket: id(3, 1) },
  closures: { squashKurt4Floor: id(6, 1) },
} as const

const ACT = CATALOGUE_IDS.activities

/** Minutes of the local day. */
const H = (hour: number): number => hour * 60
/** The centre's opening hours in force from this date (design §9). */
const SCHEDULE_FROM = '2026-01-01'
/** Public holidays: 8:00–20:00 unless closed (`range` null). */
const HOLIDAY_HOURS = { opensMinute: H(8), closesMinute: H(20) }
/** ISO weekday of Wednesday: the seeded closure is next Wednesday, so it stays in the future on every run. */
const WEDNESDAY = 3

interface ActivitySeed {
  id: string
  name: string
  slotMinutes: number
  minMinutes: number
  maxMinutes: number
  offeredMinutes: number[]
  defaultPickMode: BookingPickMode
  /** Null: a custom sport. */
  sportPreset: SportPreset | null
  /** Unset: as the schema's default, a service that takes bookings. */
  bookable?: boolean
}

interface ResourceSeed {
  id: string
  name: string
  activityIds: string[]
  surface: CourtSurface | null
  surfaceName?: string
  indoor: boolean
  floodlights: boolean
  season: { start: number; end: number } | null
}

interface AddOnSeed {
  id: string
  activityId: string
  name: string
  priceMinor: number
}

interface ExceptionSeed {
  id: string
  dateFrom: LocalDate
  dateTo: LocalDate
  reason: string
  /** null: closed all day. */
  hours: { opensMinute: number; closesMinute: number } | null
}

export interface CatalogueSeed {
  centreId: string
  activities: ActivitySeed[]
  resources: ResourceSeed[]
  addOns: AddOnSeed[]
  scheduleId: string
  /** ISO weekday 1–7 → one range in minutes of the local day. */
  week: Record<number, { opensMinute: number; closesMinute: number }>
  holidays: ExceptionSeed[]
  closure: { id: string; resourceId: string; reason: string } | null
}

export const activity = (
  activityId: string,
  name: string,
  [slotMinutes, minMinutes, maxMinutes]: [number, number, number],
  offeredMinutes: number[],
  defaultPickMode: BookingPickMode,
  sportPreset: SportPreset | null,
): ActivitySeed => ({
  id: activityId,
  name,
  slotMinutes,
  minMinutes,
  maxMinutes,
  offeredMinutes,
  defaultPickMode,
  sportPreset,
})

/** `count` courts "Kurt 1…" from resource number `first` on. */
const courts = (
  first: number,
  count: number,
  activityId: string,
  attributes: Omit<ResourceSeed, 'id' | 'name' | 'activityIds'>,
  label = 'Kurt',
): ResourceSeed[] =>
  Array.from({ length: count }, (_, i) => ({
    id: id(2, first + i),
    name: `${label} ${String(i + 1)}`,
    activityIds: [activityId],
    ...attributes,
  }))

const INDOOR = { indoor: true, floodlights: false, season: null }
const holiday = (n: number, dateFrom: LocalDate, reason = 'Státní svátek', dateTo = dateFrom): ExceptionSeed => ({
  id: id(5, n),
  dateFrom,
  dateTo,
  reason,
  hours: HOLIDAY_HOURS,
})

const JIH: CatalogueSeed = {
  centreId: CENTRE_IDS.jih,
  activities: [
    activity(ACT.squash, 'Squash', [30, 30, 120], [30, 60, 90, 120], BookingPickMode.calendar, SportPreset.squash),
    activity(
      ACT.badminton,
      'Badminton',
      [30, 60, 120],
      [60, 90, 120],
      BookingPickMode.time_slots,
      SportPreset.badminton,
    ),
    activity(ACT.padel, 'Padel', [30, 60, 90], [60, 90], BookingPickMode.time_slots, SportPreset.padel),
    activity(ACT.tenis, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis),
    activity(
      ACT.beach,
      'Beach volejbal',
      [60, 60, 120],
      [60, 120],
      BookingPickMode.calendar,
      SportPreset.beach_volleyball,
    ),
    activity(ACT.nohejbal, 'Nohejbal', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.nohejbal),
  ],
  resources: [
    ...courts(1, 6, ACT.squash, { ...INDOOR, surface: CourtSurface.wood }),
    ...courts(7, 4, ACT.badminton, { ...INDOOR, surface: null }),
    ...courts(11, 2, ACT.padel, { ...INDOOR, surface: CourtSurface.artificial_grass }),
    ...courts(13, 2, ACT.tenis, { surface: CourtSurface.clay, indoor: false, floodlights: true, season: null }),
    { id: id(2, 15), name: 'Kurt 3', activityIds: [ACT.tenis], ...INDOOR, surface: CourtSurface.carpet },
    { id: id(2, 16), name: 'Kurt 4', activityIds: [ACT.tenis], ...INDOOR, surface: CourtSurface.concrete },
    ...courts(17, 2, ACT.beach, {
      surface: CourtSurface.sand,
      indoor: false,
      floodlights: false,
      season: { start: 501, end: 930 },
    }),
    {
      // RES-1: one resource, two activities.
      id: CATALOGUE_IDS.resources.hriste,
      name: 'Kurt 5',
      activityIds: [ACT.tenis, ACT.nohejbal],
      surface: CourtSurface.concrete,
      indoor: false,
      floodlights: false,
      season: null,
    },
  ],
  addOns: [
    { id: id(3, 1), activityId: ACT.squash, name: 'Zapůjčení rakety', priceMinor: 5000 },
    { id: id(3, 2), activityId: ACT.squash, name: 'Míče', priceMinor: 3000 },
    { id: id(3, 3), activityId: ACT.tenis, name: 'Košík míčů', priceMinor: 4000 },
  ],
  scheduleId: id(4, 1),
  week: {
    1: { opensMinute: H(7), closesMinute: H(22) },
    2: { opensMinute: H(7), closesMinute: H(22) },
    3: { opensMinute: H(7), closesMinute: H(22) },
    4: { opensMinute: H(7), closesMinute: H(22) },
    5: { opensMinute: H(7), closesMinute: H(22) },
    6: { opensMinute: H(8), closesMinute: H(22) },
    7: { opensMinute: H(8), closesMinute: H(22) },
  },
  holidays: [
    holiday(1, '2026-11-17'),
    holiday(2, '2026-12-24', 'Vánoce', '2026-12-26'),
    { id: id(5, 3), dateFrom: '2027-01-01', dateTo: '2027-01-01', reason: 'Nový rok', hours: null },
    holiday(4, '2027-03-26', 'Velikonoce'),
    holiday(5, '2027-03-29', 'Velikonoce'),
    holiday(6, '2027-05-01'),
    holiday(7, '2027-05-08'),
    holiday(8, '2027-07-05'),
    holiday(9, '2027-07-06'),
    holiday(10, '2027-09-28'),
    holiday(11, '2027-10-28'),
    holiday(12, '2027-11-17'),
    holiday(13, '2027-12-24', 'Vánoce', '2027-12-26'),
  ],
  closure: {
    id: CATALOGUE_IDS.closures.squashKurt4Floor,
    resourceId: CATALOGUE_IDS.resources.squashKurt4,
    reason: 'Oprava podlahy',
  },
}

const SEVER_DAY = { opensMinute: H(8), closesMinute: H(21) }
const SEVER: CatalogueSeed = {
  centreId: CENTRE_IDS.sever,
  activities: [activity(ACT.severTennis, 'Tennis', [60, 60, 120], [60], BookingPickMode.calendar, SportPreset.tennis)],
  resources: courts(101, 2, ACT.severTennis, { ...INDOOR, surface: CourtSurface.hard }, 'Court'),
  addOns: [],
  scheduleId: id(4, 101),
  week: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((weekday) => [weekday, SEVER_DAY])),
  holidays: [],
  closure: null,
}

const VYCHOD_DAY = { opensMinute: H(10), closesMinute: H(22) }
/** Sport presets design §13: a preset on a named surface and a custom sport, neither of them a racket sport. */
const VYCHOD: CatalogueSeed = {
  centreId: CENTRE_IDS.vychod,
  activities: [
    activity(ACT.vychodBowling, 'Bowling', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.bowling),
    activity(ACT.vychodMinigolf, 'Minigolf', [60, 60, 120], [60, 120], BookingPickMode.calendar, null),
  ],
  resources: [
    ...courts(
      201,
      4,
      ACT.vychodBowling,
      { ...INDOOR, surface: CourtSurface.other, surfaceName: 'Syntetická dráha' },
      'Dráha',
    ),
    {
      id: id(2, 205),
      name: 'Hřiště',
      activityIds: [ACT.vychodMinigolf],
      surface: null,
      indoor: false,
      floodlights: false,
      season: null,
    },
  ],
  addOns: [],
  scheduleId: id(4, 201),
  week: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((weekday) => [weekday, VYCHOD_DAY])),
  holidays: [],
  closure: null,
}

/** The first Wednesday strictly after today at the centre. */
function nextWednesday(timezone: string): LocalDate {
  const today = todayIn(timezone)
  return addDays(today, (WEDNESDAY - weekdayOf(today) + 7) % 7 || 7)
}

/** Upserts the rows by fixed id (archive and soft delete undone) and replaces each parent's children. */
export async function seedCentreCatalogue(tx: Tx, seed: CatalogueSeed, timezone: string): Promise<void> {
  const { centreId } = seed
  for (const [sortOrder, a] of seed.activities.entries()) {
    const values = {
      ...a,
      customRacket: false,
      sortOrder,
      horizonDays: 14,
      calendarModeEnabled: true,
      timeSlotsModeEnabled: true,
    }
    await tx.activity.upsert({
      where: { id: a.id },
      create: { centreId, ...values },
      update: { ...values, archivedAt: null },
    })
  }
  for (const [sortOrder, { activityIds, season, surfaceName, ...r }] of seed.resources.entries()) {
    const values = {
      ...r,
      surfaceName: surfaceName ?? null,
      sortOrder,
      seasonStartMmdd: season?.start ?? null,
      seasonEndMmdd: season?.end ?? null,
    }
    await tx.resource.upsert({
      where: { id: r.id },
      create: { centreId, ...values },
      update: { ...values, archivedAt: null },
    })
    await tx.resourceActivity.deleteMany({ where: { centreId, resourceId: r.id } })
    await tx.resourceActivity.createMany({
      data: activityIds.map((activityId) => ({ centreId, resourceId: r.id, activityId })),
    })
  }
  for (const [sortOrder, addOn] of seed.addOns.entries()) {
    const values = { ...addOn, sortOrder, unit: ChargeUnit.per_booking, onlineEnabled: true }
    await tx.addOn.upsert({
      where: { id: addOn.id },
      create: { centreId, ...values },
      update: { ...values, archivedAt: null },
    })
  }
  const schedule = { validFrom: fromLocalDate(SCHEDULE_FROM), resourceId: null, usesCentreHours: false }
  await tx.openingSchedule.upsert({
    where: { id: seed.scheduleId },
    create: { id: seed.scheduleId, centreId, ...schedule },
    update: schedule,
  })
  await tx.openingHours.deleteMany({ where: { centreId, scheduleId: seed.scheduleId } })
  await tx.openingHours.createMany({
    data: Object.entries(seed.week).map(([weekday, range]) => ({
      centreId,
      scheduleId: seed.scheduleId,
      weekday: Number(weekday),
      ...range,
    })),
  })
  for (const { id: exceptionId, dateFrom, dateTo, reason, hours } of seed.holidays) {
    const values = {
      kind: OpeningExceptionKind.public_holiday,
      resourceId: null,
      dateFrom: fromLocalDate(dateFrom),
      dateTo: fromLocalDate(dateTo),
      opensMinute: hours?.opensMinute ?? null,
      closesMinute: hours?.closesMinute ?? null,
      reason,
    }
    await tx.openingException.upsert({
      where: { id: exceptionId },
      create: { id: exceptionId, centreId, ...values },
      update: { ...values, deletedAt: null },
    })
  }
  if (seed.closure) {
    const date = nextWednesday(timezone)
    const values = {
      resourceId: seed.closure.resourceId,
      startsAt: instantAt(date, H(15), timezone),
      endsAt: instantAt(date, H(18), timezone),
      reasonKind: ClosureReasonKind.repair,
      reason: seed.closure.reason,
    }
    await tx.resourceClosure.upsert({
      where: { id: seed.closure.id },
      create: { id: seed.closure.id, centreId, ...values },
      update: { ...values, deletedAt: null },
    })
  }
}

/**
 * Idempotent demo catalogue (design §9): jih's six activities, nineteen courts, add-ons, weekly hours, public holidays
 * and next Wednesday's closure; sever's tennis for the cross-centre checks; vychod's bowling and minigolf. Runs as the
 * schema owner with `app.centre_id` set per centre, because FORCE row level security applies to the owner too (ADR-0010).
 *
 * The closure's date moves with the clock: an e2e spec that asserts on it re-seeds first (so "next Wednesday" is
 * computed for the spec's own today) or derives next Wednesday the same way, never a literal date (design §13).
 */
export async function seedCatalogue(client: ExtendedPrismaClient): Promise<void> {
  for (const seed of [JIH, SEVER, VYCHOD]) {
    const { timezone } = await client.centre.findUniqueOrThrow({
      where: { id: seed.centreId },
      select: { timezone: true },
    })
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${seed.centreId}, true)`
      await seedCentreCatalogue(tx, seed, timezone)
    })
  }
}
