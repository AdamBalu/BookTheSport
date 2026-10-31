import type { Block } from './timeline.model'
import type { SlotResourceDto, SlotRowDto } from 'src/api/model'

export type CourtTime = { start: number; end: number; startsAt: string }

// A court's free starts for the chosen length, derived from the chips' `resourceIds` (no separate api read).
export const courtTimesOf = (rows: readonly SlotRowDto[], courtId: string): CourtTime[] =>
  rows.flatMap((row) =>
    row.chips.flatMap(({ state, startsAt, startMinute, endMinute, resourceIds }) =>
      state === 'free' && startsAt !== null && resourceIds.includes(courtId)
        ? [{ start: startMinute, end: endMinute, startsAt }]
        : [],
    ),
  )

// The linked blocks the day still allows at this length, in display order and within the limit. A block at another
// length or a time that is gone drops out, so the summary never lists what could not be booked.
export const pickedTimes = (
  rows: readonly SlotRowDto[],
  resources: readonly SlotResourceDto[],
  blocks: readonly Block[],
  minutes: number,
  courtLimit: number,
) =>
  resources
    .flatMap(({ id, name }) => {
      const block = blocks.find(({ resourceId }) => resourceId === id)
      const time = block && courtTimesOf(rows, id).find(({ start }) => start === block.start)
      return block?.minutes === minutes && time
        ? [{ id, name, start: time.start, minutes, startsAt: time.startsAt }]
        : []
    })
    .slice(0, courtLimit)

// One time per court: the chosen time removes it, another time moves it, a new court adds it. With a limit of one a new
// court replaces the only selection; otherwise a new court past the limit changes nothing (its chips are disabled, but
// a quick tap can arrive before that render).
export const tapTime = (
  blocks: readonly Block[],
  resourceId: string,
  start: number,
  minutes: number,
  courtLimit: number,
): Block[] => {
  const others = blocks.filter((block) => block.resourceId !== resourceId)
  if (blocks.some((block) => block.resourceId === resourceId && block.start === start)) return others
  const block = { resourceId, start, minutes }
  if (courtLimit === 1) return [block]
  return others.length >= courtLimit ? [...blocks] : [...others, block]
}

export type TimeWithCourts = { start: number; end: number; courts: SlotResourceDto[] }

// A day's start times in time order, each with its free courts in display order; a full time has none. Past times and
// times outside the opening hours are absent.
export const timeRowsOf = (rows: readonly SlotRowDto[], resources: readonly SlotResourceDto[]): TimeWithCourts[] =>
  rows
    .flatMap((row) => row.chips)
    .flatMap(({ state, startsAt, startMinute, endMinute, resourceIds }) => {
      if (state === 'taken') return [{ start: startMinute, end: endMinute, courts: [] }]
      const courts = resources.filter(({ id }) => resourceIds.includes(id))
      return state === 'free' && startsAt !== null && courts.length > 0
        ? [{ start: startMinute, end: endMinute, courts }]
        : []
    })
    .sort((a, b) => a.start - b.start)

export type DaySelection = { day: string; blocks: readonly Block[] }

// An order is one day: a tap on another day starts a new selection there; on the same day it is tapTime.
export const tapDayChip = (
  selection: DaySelection,
  day: string,
  resourceId: string,
  start: number,
  minutes: number,
  courtLimit: number,
): { day: string; blocks: Block[] } => ({
  day,
  blocks: tapTime(selection.day === day ? selection.blocks : [], resourceId, start, minutes, courtLimit),
})

// The other courts are disabled at the limit; a limit of one swaps instead.
export const atCourtLimit = (chosen: number, courtLimit: number) => courtLimit > 1 && chosen >= courtLimit
