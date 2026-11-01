/**
 * The availability contract (resources-opening-hours design §7, ADR-0039 draft): what booking, the reception calendar
 * and pricing consume, and the inputs of the pure resolver. The resolver takes its enum types from here, never from
 * the generated client (depcruise `catalogue-resolver-pure`).
 */
import type { ClosureReasonKind, OpeningExceptionKind } from '../../../generated/prisma'
import type { LocalDate } from './local-time'

export type { ClosureReasonKind, LocalDate, OpeningExceptionKind }

/** Who asks: staff see every open minute; customers are limited by the activity's horizon and by now (RES-4). */
export enum AvailabilityAudienceEnum {
  STAFF = 'staff',
  CUSTOMER = 'customer',
}

export interface InstantRange {
  startsAt: Date
  endsAt: Date
}

export interface AvailabilityQuery {
  /** Inclusive, at most 31 days. */
  from: LocalDate
  to: LocalDate
  activityId?: string
  resourceIds?: readonly string[]
  /** `customer` needs `activityId`: its horizon applies, and nothing before `now` is bookable. */
  audience: AvailabilityAudienceEnum
  now: Date
  /** `customer`: which dates this customer reaches, when a membership widens it; else up to today + the activity's horizon. */
  withinHorizon?: (date: LocalDate) => boolean
}

export interface DayClosure extends InstantRange {
  closureId: string
  reasonKind: ClosureReasonKind
}

export interface ResourceDayAvailability {
  resourceId: string
  date: LocalDate
  inSeason: boolean
  /** The hours after exceptions and the season. */
  open: InstantRange[]
  /** Closures overlapping the day, clipped to it. */
  closures: DayClosure[]
  /** `open` minus `closures`; for customers also clipped to [now, end of the horizon day). */
  bookable: InstantRange[]
}

/** The centre's own hours on one date (the public hours card): no resource data. */
export interface CentreDay {
  date: LocalDate
  ranges: InstantRange[]
  exception: { kind: OpeningExceptionKind; reason: string } | null
}

/** A range of minutes of the local day, 0 ≤ opens < closes ≤ 1440. */
export interface MinuteRange {
  opensMinute: number
  closesMinute: number
}

export interface AvailabilityActivity {
  id: string
  horizonDays: number
  archivedAt: Date | null
}

export interface AvailabilityResource {
  id: string
  seasonStartMmdd: number | null
  seasonEndMmdd: number | null
  archivedAt: Date | null
  activityIds: readonly string[]
}

export interface AvailabilitySchedule {
  /** null: the whole centre. */
  resourceId: string | null
  validFrom: LocalDate
  usesCentreHours: boolean
  hours: readonly (MinuteRange & { weekday: number })[]
}

export interface AvailabilityException {
  /** null: the whole centre. */
  resourceId: string | null
  kind: OpeningExceptionKind
  dateFrom: LocalDate
  dateTo: LocalDate
  /** null: closed all day. */
  range: MinuteRange | null
  reason: string
}

interface AvailabilityClosure extends InstantRange {
  id: string
  resourceId: string
  reasonKind: ClosureReasonKind
}

/** Everything the resolver reads, loaded by `AvailabilityService` (active rows only; resources in display order). */
export interface AvailabilityInput {
  activities: readonly AvailabilityActivity[]
  resources: readonly AvailabilityResource[]
  schedules: readonly AvailabilitySchedule[]
  exceptions: readonly AvailabilityException[]
  closures: readonly AvailabilityClosure[]
}
