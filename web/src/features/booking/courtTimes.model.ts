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

// The other courts are disabled at the limit; a limit of one swaps instead.
export const atCourtLimit = (chosen: number, courtLimit: number) => courtLimit > 1 && chosen >= courtLimit
