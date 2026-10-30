import type { Selection } from './booking.params'
import type { DayResourceDto } from 'src/api/model'

type Resource = Pick<DayResourceDto, 'id' | 'freeSlots'>

export type TapRules = {
  resources: readonly Resource[]
  slotMinutes: number
  longestMinutes: number
  courtLimit: number
}

// What a tap on a free cell does (§9, §18.7): a new selection, a changed one, or a refusal the picker toasts (G34: the
// court and the first start that is not free; G35: the court limit).
export type TapOutcome =
  | { kind: 'select'; selection: Selection | null }
  | { kind: 'notFree'; resourceId: string; minute: number }
  | { kind: 'limit' }

const starts = (from: number, to: number, slot: number) =>
  Array.from({ length: Math.max(0, (to - from) / slot) }, (_, index) => from + index * slot)

// The first start of [from, to) the court has no free slot for, or null when it is free for the whole window.
const firstTaken = (resource: Resource | undefined, from: number, to: number, slot: number) => {
  const free = new Set(resource?.freeSlots.map((freeSlot) => freeSlot.startMinute))
  return starts(from, to, slot).find((minute) => !free.has(minute)) ?? null
}

const fresh = (resourceId: string, minute: number, slotMinutes: number): TapOutcome => ({
  kind: 'select',
  selection: { start: minute, minutes: slotMinutes, resourceIds: [resourceId] },
})

const resourceOf = (rules: Pick<TapRules, 'resources'>, resourceId: string) =>
  rules.resources.find(({ id }) => id === resourceId)

// The first selected court not free for [start, end), in the selection's order.
const blocker = (rules: TapRules, selection: Selection, end: number) => {
  for (const resourceId of selection.resourceIds) {
    const minute = firstTaken(resourceOf(rules, resourceId), selection.start, end, rules.slotMinutes)
    if (minute !== null) return { resourceId, minute }
  }
  return null
}

const onSelectedCourt = (rules: TapRules, selection: Selection, resourceId: string, minute: number): TapOutcome => {
  if (minute < selection.start + selection.minutes)
    return { kind: 'select', selection: { ...selection, minutes: minute - selection.start } }
  const extended = minute + rules.slotMinutes
  if (extended - selection.start > rules.longestMinutes) return fresh(resourceId, minute, rules.slotMinutes)
  const refusal = blocker(rules, selection, extended)
  if (refusal) return { kind: 'notFree', ...refusal }
  return { kind: 'select', selection: { ...selection, minutes: extended - selection.start } }
}

// Calendar taps. A tap starts a selection on that court. On a selected court a later tap extends every selected court
// up to the longest offered length (refused when one is not free), a tap inside the window ends it there, and a tap on
// the start drops that court. On another court a tap in the start column adds the court when it is free for the whole
// window and the court limit allows; anywhere else it starts a new selection.
export const tapCell = (
  rules: TapRules,
  selection: Selection | null,
  resourceId: string,
  minute: number,
): TapOutcome => {
  if (!selection || minute < selection.start) return fresh(resourceId, minute, rules.slotMinutes)
  if (selection.resourceIds.includes(resourceId)) {
    if (minute === selection.start)
      return {
        kind: 'select',
        selection:
          selection.resourceIds.length > 1
            ? { ...selection, resourceIds: selection.resourceIds.filter((id) => id !== resourceId) }
            : null,
      }
    return onSelectedCourt(rules, selection, resourceId, minute)
  }
  if (minute !== selection.start) return fresh(resourceId, minute, rules.slotMinutes)
  if (selection.resourceIds.length >= rules.courtLimit) return { kind: 'limit' }
  const taken = firstTaken(
    resourceOf(rules, resourceId),
    selection.start,
    selection.start + selection.minutes,
    rules.slotMinutes,
  )
  if (taken !== null) return { kind: 'notFree', resourceId, minute: taken }
  return { kind: 'select', selection: { ...selection, resourceIds: [...selection.resourceIds, resourceId] } }
}

// The selection as the day still allows it: courts that are gone or no longer free for the window drop out.
export const liveSelection = (rules: Pick<TapRules, 'resources' | 'slotMinutes'>, selection: Selection | null) => {
  if (!selection) return null
  const end = selection.start + selection.minutes
  const resourceIds = selection.resourceIds.filter((id) => {
    const resource = resourceOf(rules, id)
    return resource !== undefined && firstTaken(resource, selection.start, end, rules.slotMinutes) === null
  })
  return resourceIds.length > 0 ? { ...selection, resourceIds } : null
}
