import {
  BookingPickMode,
  ChargeUnit,
  ClosureReasonKind,
  CourtSurface,
  OpeningExceptionKind,
  SportPreset,
} from '../../../../generated/prisma'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  todayIn,
  weekdayOf,
} from '../../../catalogue/availability/local-time'
import { SampleTx as Tx } from './sample-tx'

/** Minutes of the local day. */
const H = (hour: number): number => hour * 60
/** The centre's opening hours in force from this date (design §9). */
const SCHEDULE_FROM = '2026-01-01'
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

export interface ResourceSeed {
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

export interface ExceptionSeed {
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

/** The first Wednesday strictly after today at the centre. */
function nextWednesday(timezone: string, now: Date): LocalDate {
  const today = todayIn(timezone, now)
  return addDays(today, (WEDNESDAY - weekdayOf(today) + 7) % 7 || 7)
}

/**
 * Upserts the rows by fixed id (archive and soft delete undone) and replaces each parent's children; the closure falls
 * on the first Wednesday after `now` at the centre.
 */
export async function seedCentreCatalogue(
  tx: Tx,
  seed: CatalogueSeed,
  timezone: string,
  now: Date = new Date(),
): Promise<void> {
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
    const date = nextWednesday(timezone, now)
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
