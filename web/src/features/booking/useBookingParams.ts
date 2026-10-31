import { useSearchParams } from 'react-router'

import { applyChange, type ParamChange, readParams } from './booking.params'

// Every change replaces the history entry: the back button leaves the picker instead of stepping through taps.
// A tap commits before the next one can arrive. By default the router commits in a transition, about 100 ms on a full
// day, and until then a handler still has the old render's selection and link: a tap overwrote another, and "Pokračovat"
// held fewer courts than the link. An effect cannot flush, so its change goes through `updateFromEffect`.
export const useBookingParams = () => {
  const [search, setSearch] = useSearchParams()
  const update = (change: ParamChange) => {
    setSearch((current) => applyChange(current, change), { replace: true, flushSync: true })
  }
  const updateFromEffect = (change: ParamChange) => {
    setSearch((current) => applyChange(current, change), { replace: true })
  }
  return { params: readParams(search), search, update, updateFromEffect }
}
