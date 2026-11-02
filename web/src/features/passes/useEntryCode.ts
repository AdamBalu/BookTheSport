import { useQuery } from '@tanstack/react-query'

import { meEntryCode } from 'src/api/endpoints/me/me'
import { useCentreModules } from 'src/centre/useCentre'

// The screen's gate (design §6.5): a code to show at the desk where entry is by a scan.
export const useEntryCodeShown = () => {
  const { checkIn, passes, reservations } = useCentreModules()
  return checkIn && passes && !reservations
}

// POST, because the first read makes the code; it stays the same afterwards, so one read a visit does (§9.3).
export const useEntryCode = (enabled: boolean) =>
  useQuery({
    queryKey: ['/me/entry-code'],
    queryFn: ({ signal }) => meEntryCode(signal),
    enabled,
    retry: false,
    staleTime: Infinity,
  })
