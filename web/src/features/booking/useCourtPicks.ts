import type { ParamChange } from './booking.params'

export type CourtPicks = {
  ids: readonly string[]
  toggle: (id: string) => void
  clear: () => void
}

// The courts picked on the map, in the link.
export const useCourtPicks = (ids: readonly string[], update: (change: ParamChange) => void): CourtPicks => ({
  ids,
  toggle: (id) => {
    update({ picks: ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id] })
  },
  clear: () => {
    update({ picks: [] })
  },
})
