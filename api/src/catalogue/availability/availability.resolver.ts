/**
 * The one computation of open and bookable resource time (resources-opening-hours design §7, ADR-0039 draft). Pure: no
 * Nest, no Prisma, no clock (depcruise `catalogue-resolver-pure`); `AvailabilityService` loads the inputs and passes
 * `now`. Bookings are not its concern: consumers subtract them.
 */
import {
  AvailabilityAudienceEnum,
  AvailabilityException,
  AvailabilityInput,
  AvailabilityQuery,
  AvailabilityResource,
  AvailabilitySchedule,
  CentreDay,
  DayClosure,
  InstantRange,
  LocalDate,
  MinuteRange,
  ResourceDayAvailability,
} from './availability.types'
import { addDays, datesBetween, instantAt, isInSeason, todayIn, weekdayOf } from './local-time'

/** The minute that ends a local day (24:00). */
const DAY_END_MINUTE = 1440
const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]

type Closure = AvailabilityInput['closures'][number]

/**
 * The inputs grouped by scope (null: the centre) once per call, schedules newest first, and `instantAt` memoised per
 * (date, minute): a 31-day window over 200 resources converts the same few minutes thousands of times (design §13).
 */
interface Index {
  exceptions: Map<string | null, AvailabilityException[]>
  schedules: Map<string | null, AvailabilitySchedule[]>
  closures: Map<string, Closure[]>
  instant: (date: LocalDate, minute: number) => Date
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const group = groups.get(key(item))
    if (group) group.push(item)
    else groups.set(key(item), [item])
  }
  return groups
}

function indexOf(input: AvailabilityInput, tz: string): Index {
  const schedules = groupBy(input.schedules, (schedule) => schedule.resourceId)
  for (const group of schedules.values()) group.sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))
  const instants = new Map<string, Date>()
  return {
    exceptions: groupBy(input.exceptions, (exception) => exception.resourceId),
    schedules,
    closures: groupBy(input.closures, (closure) => closure.resourceId),
    instant: (date, minute) => {
      const key = `${date}@${String(minute)}`
      let instant = instants.get(key)
      if (!instant) instants.set(key, (instant = instantAt(date, minute, tz)))
      return instant
    },
  }
}

/** `YYYY-MM-DD` strings order like the dates they name. */
const exceptionOn = (index: Index, resourceId: string | null, date: LocalDate): AvailabilityException | undefined =>
  index.exceptions.get(resourceId)?.find((exception) => exception.dateFrom <= date && date <= exception.dateTo)

/** The scope's version in force on `date`: the latest `validFrom` ≤ `date`. */
const scheduleInForce = (index: Index, resourceId: string | null, date: LocalDate): AvailabilitySchedule | undefined =>
  index.schedules.get(resourceId)?.find((schedule) => schedule.validFrom <= date)

/** An ISO weekday's ranges in a version, by opening; a weekday without rows is closed. */
const weekdayRanges = (schedule: AvailabilitySchedule, weekday: number): MinuteRange[] =>
  schedule.hours
    .filter((hours) => hours.weekday === weekday)
    .map(({ opensMinute, closesMinute }) => ({ opensMinute, closesMinute }))
    .sort((a, b) => a.opensMinute - b.opensMinute)

const exceptionRanges = (exception: AvailabilityException): MinuteRange[] => (exception.range ? [exception.range] : [])

/** Precedence 2–5: the resource's exception, the centre's exception, the resource's version, the centre's version. */
function resourceRanges(index: Index, resourceId: string, date: LocalDate): MinuteRange[] {
  const exception = exceptionOn(index, resourceId, date) ?? exceptionOn(index, null, date)
  if (exception) return exceptionRanges(exception)
  const own = scheduleInForce(index, resourceId, date)
  if (own && !own.usesCentreHours) return weekdayRanges(own, weekdayOf(date))
  const centre = scheduleInForce(index, null, date)
  return centre ? weekdayRanges(centre, weekdayOf(date)) : []
}

/** Minute ranges as instants; a range that falls wholly into a spring-forward gap is empty and dropped. */
const toInstants = (index: Index, date: LocalDate, ranges: MinuteRange[]): InstantRange[] =>
  ranges
    .map((range) => ({
      startsAt: index.instant(date, range.opensMinute),
      endsAt: index.instant(date, range.closesMinute),
    }))
    .filter((range) => range.startsAt < range.endsAt)

/** `ranges` minus every cut. Both sorted by start; the ranges never overlap each other. */
function subtract(ranges: InstantRange[], cuts: readonly InstantRange[]): InstantRange[] {
  let rest = ranges
  for (const cut of cuts) {
    rest = rest.flatMap((range) => {
      if (cut.endsAt <= range.startsAt || cut.startsAt >= range.endsAt) return [range]
      const pieces: InstantRange[] = []
      if (range.startsAt < cut.startsAt) pieces.push({ startsAt: range.startsAt, endsAt: cut.startsAt })
      if (cut.endsAt < range.endsAt) pieces.push({ startsAt: cut.endsAt, endsAt: range.endsAt })
      return pieces
    })
  }
  return rest
}

/** Nothing before `from` (customers: nothing before now). */
const notBefore = (ranges: InstantRange[], from: Date): InstantRange[] =>
  ranges
    .filter((range) => range.endsAt > from)
    .map((range) => (range.startsAt < from ? { startsAt: from, endsAt: range.endsAt } : range))

/**
 * A resource takes part when it is not archived and serves a non-archived activity (the queried one, when given):
 * archiving an activity hides it, while its multi-purpose resources stay for their other activities (design §2.7).
 */
function eligibleResources(input: AvailabilityInput, query: AvailabilityQuery): AvailabilityResource[] {
  const liveActivities = new Set(input.activities.filter((a) => a.archivedAt === null).map((a) => a.id))
  const wanted = query.resourceIds ? new Set(query.resourceIds) : null
  return input.resources.filter(
    (resource) =>
      resource.archivedAt === null &&
      (wanted === null || wanted.has(resource.id)) &&
      resource.activityIds.some(
        (activityId) =>
          liveActivities.has(activityId) && (query.activityId === undefined || activityId === query.activityId),
      ),
  )
}

/**
 * The dates a customer may book: up to today + the activity's horizon (RES-4), or the caller's own when a membership
 * widens it (passes design §2.3). Staff are never limited, which reads as null.
 */
function customerReach(
  input: AvailabilityInput,
  query: AvailabilityQuery,
  tz: string,
): ((date: LocalDate) => boolean) | null {
  if (query.audience !== AvailabilityAudienceEnum.CUSTOMER) return null
  if (query.withinHorizon !== undefined) return query.withinHorizon
  const activity = input.activities.find((a) => a.id === query.activityId)
  // Without the activity no resource is eligible anyway (the service answers 404 for an unknown one).
  const lastDate = addDays(todayIn(tz, query.now), activity?.horizonDays ?? 0)
  return (date) => date <= lastDate
}

function dayClosures(index: Index, resourceId: string, day: InstantRange): DayClosure[] {
  return (index.closures.get(resourceId) ?? [])
    .filter((closure) => closure.startsAt < day.endsAt && closure.endsAt > day.startsAt)
    .map((closure) => ({
      closureId: closure.id,
      reasonKind: closure.reasonKind,
      startsAt: closure.startsAt > day.startsAt ? closure.startsAt : day.startsAt,
      endsAt: closure.endsAt < day.endsAt ? closure.endsAt : day.endsAt,
    }))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}

/**
 * Every eligible resource on every date of the query, by date and then in the order of `input.resources`:
 * the season (precedence 1), then `resourceRanges` (2–5), then the closures, then the customer horizon and now.
 */
export function resolveAvailability(
  input: AvailabilityInput,
  query: AvailabilityQuery,
  tz: string,
): ResourceDayAvailability[] {
  const index = indexOf(input, tz)
  const resources = eligibleResources(input, query)
  const reach = customerReach(input, query, tz)
  return datesBetween(query.from, query.to).flatMap((date) => {
    const day = { startsAt: index.instant(date, 0), endsAt: index.instant(date, DAY_END_MINUTE) }
    return resources.map((resource) => {
      const inSeason = isInSeason(date, resource.seasonStartMmdd, resource.seasonEndMmdd)
      const open = inSeason ? toInstants(index, date, resourceRanges(index, resource.id, date)) : []
      const closures = dayClosures(index, resource.id, day)
      const bookable = subtract(open, closures)
      const forCustomer = reach === null ? bookable : reach(date) ? notBefore(bookable, query.now) : []
      return { resourceId: resource.id, date, inSeason, open, closures, bookable: forCustomer }
    })
  })
}

/**
 * The centre's own hours on `date` (precedence 3 and 5: its exception, else its version in force) and the weekly hours
 * of that version, ISO weekdays 1–7 ([] when it has none): the public hours card. No resource data.
 */
export function resolveCentreHours(
  input: AvailabilityInput,
  date: LocalDate,
  tz: string,
): { day: CentreDay; week: { weekday: number; ranges: MinuteRange[] }[] } {
  const index = indexOf(input, tz)
  const exception = exceptionOn(index, null, date)
  const schedule = scheduleInForce(index, null, date)
  const ranges = exception ? exceptionRanges(exception) : schedule ? weekdayRanges(schedule, weekdayOf(date)) : []
  return {
    day: {
      date,
      ranges: toInstants(index, date, ranges),
      exception: exception ? { kind: exception.kind, reason: exception.reason } : null,
    },
    week: schedule ? ISO_WEEKDAYS.map((weekday) => ({ weekday, ranges: weekdayRanges(schedule, weekday) })) : [],
  }
}
