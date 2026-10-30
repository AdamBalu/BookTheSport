import type { Selection } from './booking.params'
import type { SlotChipDto, SlotRowDto } from 'src/api/model'

// §18.7: a chip is free for `count` courts when that many are free for the whole length; otherwise it is drawn taken.
// Positions never change (BKG-14): only states do.
export const chipFreeFor = (chip: SlotChipDto, count: number) =>
  chip.state === 'free' && chip.resourceIds.length >= count

export const anyFreeFor = (rows: readonly SlotRowDto[], count: number) =>
  rows.some((row) => row.chips.some((chip) => chipFreeFor(chip, count)))

// The selected chip and its courts: the chosen ones while they are still free there, else the first `count` of the
// chip's free courts (the api lists them in display order, the first is the one it assigns).
export const chipSelection = (rows: readonly SlotRowDto[], selection: Selection | null, count: number) => {
  if (!selection) return null
  const chip = rows.flatMap((row) => row.chips).find((candidate) => candidate.startMinute === selection.start)
  if (!chip || !chipFreeFor(chip, count)) return null
  const { startsAt } = chip
  if (startsAt === null) return null
  const kept = selection.resourceIds.filter((id) => chip.resourceIds.includes(id))
  const resourceIds = kept.length === count ? kept : chip.resourceIds.slice(0, count)
  return { chip, startsAt, resourceIds }
}
