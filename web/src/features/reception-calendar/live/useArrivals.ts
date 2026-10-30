import { useState } from 'react'

type Seen = { view: string; ids: ReadonlySet<string>; arrived: ReadonlySet<string> }

// The blocks that arrived by a live update of the same view (G-R8): they enter once with the 8 px rise. A new view
// (another day, activity or court) starts from what it first shows, so switching never animates anything.
export const useArrivals = (view: string | null, ids: readonly string[]) => {
  const [seen, setSeen] = useState<Seen>({ view: view ?? '', ids: new Set(ids), arrived: new Set() })
  if (view !== null && view !== seen.view) {
    setSeen({ view, ids: new Set(ids), arrived: new Set() })
  } else if (view !== null && ids.some((id) => !seen.ids.has(id))) {
    const fresh = ids.filter((id) => !seen.ids.has(id))
    setSeen({ view, ids: new Set([...seen.ids, ...fresh]), arrived: new Set([...seen.arrived, ...fresh]) })
  }
  return seen.view === view ? seen.arrived : new Set<string>()
}
