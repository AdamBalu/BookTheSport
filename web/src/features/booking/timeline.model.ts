import type { DayResourceDto } from 'src/api/model'

type Resource = Pick<DayResourceDto, 'id' | 'freeSlots'>

// A chosen block: one court, its own start and length (owner 2026-10-30: one free block per court).
export type Block = { resourceId: string; start: number; minutes: number }

export type TapRules = { resources: readonly Resource[]; slotMinutes: number; courtLimit: number }

// What a tap on a free cell does: the changed blocks, or a refusal the picker toasts (G34: the court and the first
// start that is not free; G35: the court limit).
export type TapOutcome =
  { kind: 'select'; blocks: Block[] } | { kind: 'notFree'; resourceId: string; minute: number } | { kind: 'limit' }

const starts = (from: number, to: number, slot: number) =>
  Array.from({ length: Math.max(0, (to - from) / slot) }, (_, index) => from + index * slot)

const resourceOf = (rules: Pick<TapRules, 'resources'>, resourceId: string) =>
  rules.resources.find(({ id }) => id === resourceId)

// The first start of [from, to) the court has no free slot for, or null when it is free for the whole window.
const firstTaken = (resource: Resource | undefined, from: number, to: number, slot: number) => {
  const free = new Set(resource?.freeSlots.map((freeSlot) => freeSlot.startMinute))
  return starts(from, to, slot).find((minute) => !free.has(minute)) ?? null
}

const replaced = (blocks: readonly Block[], block: Block) =>
  blocks.map((candidate) => (candidate.resourceId === block.resourceId ? block : candidate))

// Calendar taps, one block per court. An empty court: the tap starts a one-slot block there (refused at the court
// limit). On the court's block: a tap on its start removes it, a tap inside ends it with that slot, a tap after or before
// it extends it there when every slot between is free (else the first one that is not is refused).
export const tapCell = (rules: TapRules, blocks: readonly Block[], resourceId: string, minute: number): TapOutcome => {
  const { slotMinutes } = rules
  const block = blocks.find((candidate) => candidate.resourceId === resourceId)
  if (!block) {
    if (blocks.length >= rules.courtLimit) return { kind: 'limit' }
    return { kind: 'select', blocks: [...blocks, { resourceId, start: minute, minutes: slotMinutes }] }
  }
  const end = block.start + block.minutes
  if (minute === block.start)
    return { kind: 'select', blocks: blocks.filter((candidate) => candidate.resourceId !== resourceId) }
  if (minute > block.start && minute < end)
    return { kind: 'select', blocks: replaced(blocks, { ...block, minutes: minute + slotMinutes - block.start }) }
  const [from, to] = minute >= end ? [end, minute + slotMinutes] : [minute, block.start]
  const taken = firstTaken(resourceOf(rules, resourceId), from, to, slotMinutes)
  if (taken !== null) return { kind: 'notFree', resourceId, minute: taken }
  const start = Math.min(block.start, minute)
  return { kind: 'select', blocks: replaced(blocks, { resourceId, start, minutes: Math.max(end, to) - start }) }
}

// The blocks the day still allows: a block whose court is gone or no longer free for its window drops out.
export const liveBlocks = (rules: Pick<TapRules, 'resources' | 'slotMinutes'>, blocks: readonly Block[]) =>
  blocks.filter((block) => {
    const resource = resourceOf(rules, block.resourceId)
    return (
      resource !== undefined &&
      firstTaken(resource, block.start, block.start + block.minutes, rules.slotMinutes) === null
    )
  })

// A mouse drag along one court (owner 2026-10-30): from the press to the release, stopping at the last free slot
// before a taken or past one. A press on an edge of the court's block resizes it (its other edge stays).
export const dragBlock = (
  rules: TapRules,
  blocks: readonly Block[],
  resourceId: string,
  anchor: number,
  target: number,
): TapOutcome => {
  const { slotMinutes } = rules
  const free = new Set(resourceOf(rules, resourceId)?.freeSlots.map((slot) => slot.startMinute))
  const block = blocks.find((candidate) => candidate.resourceId === resourceId)
  const first = block?.start
  const last = block ? block.start + block.minutes - slotMinutes : undefined
  const fixed = anchor === first ? (last ?? anchor) : anchor === last ? (first ?? anchor) : anchor
  if (!block && blocks.length >= rules.courtLimit) return { kind: 'limit' }
  const step = target >= fixed ? slotMinutes : -slotMinutes
  let reach = fixed
  while (reach !== target && free.has(reach + step)) reach += step
  const dragged = { resourceId, start: Math.min(fixed, reach), minutes: Math.abs(reach - fixed) + slotMinutes }
  return { kind: 'select', blocks: block ? replaced(blocks, dragged) : [...blocks, dragged] }
}
