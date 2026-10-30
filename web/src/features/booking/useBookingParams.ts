import { useSearchParams } from 'react-router'

import { applyChange, type ParamChange, readParams } from './booking.params'

// Every change replaces the history entry: the back button leaves the picker instead of stepping through taps.
export const useBookingParams = () => {
  const [search, setSearch] = useSearchParams()
  const update = (change: ParamChange) => {
    setSearch((current) => applyChange(current, change), { replace: true })
  }
  return { params: readParams(search), search, update }
}
