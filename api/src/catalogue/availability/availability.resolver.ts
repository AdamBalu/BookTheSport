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

/** `YYYY-MM-DD` strings order like the dates they name. */
const covers = (exception: AvailabilityException, date: LocalDate): boolean =>
  exception.dateFrom <= date && date <= exception.dateTo

const exceptionOn = (
  input: AvailabilityInput,
  resourceId: string | null,
  date: LocalDate,
): AvailabilityException | undefined =>
  input.exceptions.find((exception) => exception.resourceId === resourceId && covers(exception, date))

/** The scope's version in force on `date`: the latest `validFrom` ≤ `date`. */
function scheduleInForce(
  input: AvailabilityInput,
  resourceId: string | null,
  date: LocalDate,
): AvailabilitySchedule | undefined {
  let found: AvailabilitySchedule | undefined
  for (const schedule of input.schedules) {
    if (schedule.resourceId !== resourceId || schedule.validFrom > date) continue
    if (!found || schedule.validFrom > found.validFrom) found = schedule
  }
  return found
}

/** An ISO weekday's ranges in a version, by opening; a weekday without rows is closed. */
const weekdayRanges = (schedule: AvailabilitySchedule, weekday: number): MinuteRange[] =>
  schedule.hours
    .filter((hours) => hours.weekday === weekday)
    .map(({ opensMinute, closesMinute }) => ({ opensMinute, closesMinute }))
    .sort((a, b) => a.opensMinute - b.opensMinute)

const exceptionRanges = (exception: AvailabilityException): MinuteRange[] => (exception.range ? [exception.range] : [])

/** Precedence 2–5: the resource's exception, the centre's exception, the resource's version, the centre's version. */
function resourceRanges(input: AvailabilityInput, resourceId: string, date: LocalDate): MinuteRange[] {
  const exception = exceptionOn(input, resourceId, date) ?? exceptionOn(input, null, date)
  if (exception) return exceptionRanges(exception)
  const own = scheduleInForce(input, resourceId, date)
  if (own && !own.usesCentreHours) return weekdayRanges(own, weekdayOf(date))
  const centre = scheduleInForce(input, null, date)
  return centre ? weekdayRanges(centre, weekdayOf(date)) : []
}

/** Minute ranges as instants; a range that falls wholly into a spring-forward gap is empty and dropped. */
const toInstants = (date: LocalDate, ranges: MinuteRange[], tz: string): InstantRange[] =>
  ranges
    .map((range) => ({
      startsAt: instantAt(date, range.opensMinute, tz),
      endsAt: instantAt(date, range.closesMinute, tz),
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

/** The last date a customer may book: today + the activity's horizon (RES-4). Staff are never limited. */
function customerLastDate(input: AvailabilityInput, query: AvailabilityQuery, tz: string): LocalDate | null {
  if (query.audience !== AvailabilityAudienceEnum.CUSTOMER) return null
  const activity = input.activities.find((a) => a.id === query.activityId)
  // Without the activity no resource is eligible anyway (the service answers 404 for an unknown one).
  return addDays(todayIn(tz, query.now), activity?.horizonDays ?? 0)
}

function dayClosures(input: AvailabilityInput, resourceId: string, day: InstantRange): DayClosure[] {
  return input.closures
    .filter(
      (closure) => closure.resourceId === resourceId && closure.startsAt < day.endsAt && closure.endsAt > day.startsAt,
    )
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
  const resources = eligibleResources(input, query)
  const lastDate = customerLastDate(input, query, tz)
  return datesBetween(query.from, query.to).flatMap((date) => {
    const day = { startsAt: instantAt(date, 0, tz), endsAt: instantAt(date, DAY_END_MINUTE, tz) }
    return resources.map((resource) => {
      const inSeason = isInSeason(date, resource.seasonStartMmdd, resource.seasonEndMmdd)
      const open = inSeason ? toInstants(date, resourceRanges(input, resource.id, date), tz) : []
      const closures = dayClosures(input, resource.id, day)
      const bookable = subtract(open, closures)
      const forCustomer = lastDate === null ? bookable : date > lastDate ? [] : notBefore(bookable, query.now)
      return { resourceId: resource.id, date, inSeason, open, closures, bookable: forCustomer }
    })
  })
}

/** The centre's hours on `date` (precedence 3 and 5): its exception, else its version in force. No resource data. */
export function resolveCentreDay(input: AvailabilityInput, date: LocalDate, tz: string): CentreDay {
  const exception = exceptionOn(input, null, date)
  const schedule = scheduleInForce(input, null, date)
  const ranges = exception ? exceptionRanges(exception) : schedule ? weekdayRanges(schedule, weekdayOf(date)) : []
  return {
    date,
    ranges: toInstants(date, ranges, tz),
    exception: exception ? { kind: exception.kind, reason: exception.reason } : null,
  }
}

/** The weekly hours of the centre's version in force on `date`, ISO weekdays 1–7; [] when it has none. */
export function centreWeekOn(input: AvailabilityInput, date: LocalDate): { weekday: number; ranges: MinuteRange[] }[] {
  const schedule = scheduleInForce(input, null, date)
  if (!schedule) return []
  return ISO_WEEKDAYS.map((weekday) => ({ weekday, ranges: weekdayRanges(schedule, weekday) }))
}
