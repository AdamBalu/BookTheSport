import { useResourceClosuresGetImpact } from 'src/api/endpoints/resource-closures/resource-closures'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { ResourceClosuresGetImpactParams } from 'src/api/model'

const IMPACT_DEBOUNCE_MS = 300
const NO_WINDOW: ResourceClosuresGetImpactParams = {
  resourceId: '',
  startsOn: '',
  startsAtMinute: 0,
  endsOn: '',
  endsAtMinute: 0,
}

// How many bookings the closure on screen would meet, asked once the window has stayed put for 300 ms; 0 while
// the window is incomplete or still changing.
export const useClosureImpact = (window: ResourceClosuresGetImpactParams | null) => {
  const key = window ? JSON.stringify(window) : ''
  const settled = useDebouncedValue(key, IMPACT_DEBOUNCE_MS)
  const ready = window !== null && settled === key
  const impact = useResourceClosuresGetImpact(window ?? NO_WINDOW, { query: { enabled: ready } })
  return ready ? (impact.data?.affectedBookingCount ?? 0) : 0
}
