/**
 * The one definition of free time (customer-booking design §2.9, ADR draft E). Pure (depcruise
 * `booking-free-time-pure`): the availability resolver's customer time minus the active bookings, cut into the
 * activity's slot grid from local midnight. The timeline, the chip grid, the date chips, the month dots, the home cards
 * and the sold-out alternatives all build on it.
 */
import type { InstantRange, ResourceDayAvailability } from '../../catalogue/availability/availability.types'
import { instantAt, LocalDate } from '../../catalogue/availability/local-time'

const MINUTE_MS = 60_000
const DAY_MINUTES = 1440

export type SlotKind = 'free' | 'booked' | 'past' | 'closed'
export type DayState = 'free' | 'sold_out' | 'closed' | 'past' | 'beyond_horizon'

/** A booking that blocks its time (already filtered by `blocksTime`). */
export interface BlockingBooking {
  resourceId: string
  startsAt: Date
  endsAt: Date
}

/** One cell of the day's grid: wall-clock minutes of the local day and its instants. */
export interface GridSlot {
  startMinute: number
  endMinute: number
  startsAt: Date
  endsAt: Date
}

export interface ResourceDay {
  resourceId: string
  /** Aligned with `FreeTimeDay.slots`. */
  kinds: SlotKind[]
  /** Per slot: inside the resource's open hours, closures included (the span the timeline draws). */
  open: boolean[]
  /** Per slot: inside open hours and under no closure: time the court is in service (the grid's "taken"). */
  inService: boolean[]
}

export interface FreeTimeDay {
  date: LocalDate
  slotMinutes: number
  /** The whole local day, `slotMinutes` apart from 0:00. */
  slots: GridSlot[]
  /** The resources in display order. */
  resources: ResourceDay[]
  /** Slot indices [first, last] inside some resource's open hours; null when nothing is open. */
  span: { first: number; last: number } | null
}

export interface FreeStart {
  /** Index into `FreeTimeDay.slots`. */
  index: number
  /** The resources free for the whole length, in display order (the first is assigned). */
  resourceIds: string[]
}

const contains = (ranges: readonly InstantRange[], slot: GridSlot): boolean =>
  ranges.some((range) => range.startsAt <= slot.startsAt && slot.endsAt <= range.endsAt)
const overlaps = (range: InstantRange, slot: GridSlot): boolean =>
  range.startsAt < slot.endsAt && range.endsAt > slot.startsAt

/**
 * The grid of `date`: `[s, s + slot)` from local midnight. A wall-clock slot whose instants are not `slotMinutes`
 * apart (the DST night: a missing or doubled hour) is never bookable, so it is `closed`; opening hours never cover it.
 */
function gridOf(date: LocalDate, slotMinutes: number, tz: string): GridSlot[] {
  return Array.from({ length: DAY_MINUTES / slotMinutes }, (_, i) => {
    const startMinute = i * slotMinutes
    const endMinute = startMinute + slotMinutes
    return {
      startMinute,
      endMinute,
      startsAt: instantAt(date, startMinute, tz),
      endsAt: instantAt(date, endMinute, tz),
    }
  })
}

/**
 * A slot is `free` inside `bookable` and overlapping no active booking; `booked` inside `open`, under no closure and
 * overlapping an active booking; `past` inside `open` and started before now; `closed` otherwise (outside hours or the
 * season, under a closure, a DST slot).
 */
function kindOf(
  slot: GridSlot,
  day: ResourceDayAvailability,
  bookings: readonly BlockingBooking[],
  slotMinutes: number,
  now: Date,
): SlotKind {
  if (slot.endsAt.getTime() - slot.startsAt.getTime() !== slotMinutes * MINUTE_MS) return 'closed'
  const booked = bookings.some((booking) => overlaps(booking, slot))
  if (contains(day.bookable, slot) && !booked) return 'free'
  if (!contains(day.open, slot)) return 'closed'
  if (booked && !day.closures.some((closure) => overlaps(closure, slot))) return 'booked'
  return slot.startsAt < now ? 'past' : 'closed'
}

/** The slot kinds of one date for the resolver's rows of that date (in display order) and the blocking bookings. */
export function freeTimeOf(
  date: LocalDate,
  availability: readonly ResourceDayAvailability[],
  bookings: readonly BlockingBooking[],
  { slotMinutes, now, tz }: { slotMinutes: number; now: Date; tz: string },
): FreeTimeDay {
  const slots = gridOf(date, slotMinutes, tz)
  const resources = availability
    .filter((day) => day.date === date)
    .map((day) => {
      const own = bookings.filter((booking) => booking.resourceId === day.resourceId)
      return {
        resourceId: day.resourceId,
        kinds: slots.map((slot) => kindOf(slot, day, own, slotMinutes, now)),
        open: slots.map((slot) => contains(day.open, slot)),
        inService: slots.map(
          (slot) => contains(day.open, slot) && !day.closures.some((closure) => overlaps(closure, slot)),
        ),
      }
    })
  const isOpen = (i: number) => resources.some((resource) => resource.open[i])
  const first = slots.findIndex((_, i) => isOpen(i))
  const last = slots.findLastIndex((_, i) => isOpen(i))
  const span = first === -1 ? null : { first, last }
  return { date, slotMinutes, slots, resources, span }
}

/** The grid slot at `index` (a valid index of `day.slots`). */
export function slotAt(day: FreeTimeDay, index: number): GridSlot {
  const slot = day.slots[index]
  if (!slot) throw new Error(`${String(index)} is not a slot of ${day.date}.`)
  return slot
}

/** Whether `resource` has `count` consecutive free slots from `index`. */
const freeRun = (resource: ResourceDay, index: number, count: number): boolean =>
  index + count <= resource.kinds.length && resource.kinds.slice(index, index + count).every((kind) => kind === 'free')

/** The resources free for `minutes` from slot `index`, in display order. */
export function freeResourcesAt(day: FreeTimeDay, index: number, minutes: number): string[] {
  const count = minutes / day.slotMinutes
  return day.resources.filter((resource) => freeRun(resource, index, count)).map((resource) => resource.resourceId)
}

/** The start times free for `minutes` (some resource has `minutes / slot` consecutive free slots), in time order. */
export function freeStartsOf(day: FreeTimeDay, minutes: number): FreeStart[] {
  return day.slots
    .map((_, index) => ({ index, resourceIds: freeResourcesAt(day, index, minutes) }))
    .filter((start) => start.resourceIds.length > 0)
}

/**
 * The day state (design §2.9): `past` before today, `beyond_horizon` on a date the horizon doesn't reach, `closed` when no slot
 * of any court is free or booked from now on (nothing open, every court under a closure, or today after the last
 * start: every slot is `past` or `closed`), `sold_out` when some time is booked and no start is free for the shortest offered
 * length, else `free`.
 */
export function dayStateOf(
  day: FreeTimeDay,
  freeCount: number,
  { today, withinHorizon, now }: { today: LocalDate; withinHorizon: (date: LocalDate) => boolean; now: Date },
): DayState {
  if (day.date < today) return 'past'
  if (!withinHorizon(day.date)) return 'beyond_horizon'
  // In play: a slot that is free, or booked and not yet started (a booking under way cannot be followed by a start).
  const inPlay = day.resources.some((resource) =>
    resource.kinds.some((kind, i) => kind === 'free' || (kind === 'booked' && slotAt(day, i).startsAt >= now)),
  )
  if (!inPlay) return 'closed'
  return freeCount === 0 ? 'sold_out' : 'free'
}

/** Maximal stretches of one kind inside the span, in minutes of the local day (the calendar timeline). */
export function runsOf(
  day: FreeTimeDay,
  resource: ResourceDay,
): { kind: SlotKind; startMinute: number; endMinute: number }[] {
  if (day.span === null) return []
  const runs: { kind: SlotKind; startMinute: number; endMinute: number }[] = []
  for (let i = day.span.first; i <= day.span.last; i++) {
    const kind = resource.kinds[i] ?? 'closed'
    const slot = slotAt(day, i)
    const last = runs.at(-1)
    if (last?.kind === kind && last.endMinute === slot.startMinute) last.endMinute = slot.endMinute
    else runs.push({ kind, startMinute: slot.startMinute, endMinute: slot.endMinute })
  }
  return runs
}
