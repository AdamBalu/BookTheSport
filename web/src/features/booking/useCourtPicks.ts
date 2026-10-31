import { useEffect, useRef } from 'react'

import type { ParamChange } from './booking.params'

export type CourtPicks = {
  ids: readonly string[]
  toggle: (id: string) => void
  clear: () => void
}

// The courts picked on the map, in the link. A quick second tap builds on the first, not on the render it was drawn in:
// the router commits a change in a transition.
export const useCourtPicks = (ids: readonly string[], update: (change: ParamChange) => void): CourtPicks => {
  const untilCommitted = useRef<readonly string[] | null>(null)
  const key = ids.join(',')
  useEffect(() => {
    // An earlier tap's commit may arrive while a later tap waits: only the last one written ends the wait.
    if (untilCommitted.current?.join(',') === key) untilCommitted.current = null
  }, [key])

  const write = (next: readonly string[]) => {
    untilCommitted.current = next.join(',') === key ? null : next
    update({ picks: next })
  }
  return {
    ids,
    toggle: (id) => {
      const current = untilCommitted.current ?? ids
      write(current.includes(id) ? current.filter((other) => other !== id) : [...current, id])
    },
    clear: () => {
      write([])
    },
  }
}
