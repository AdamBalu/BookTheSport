import { useQueryClient } from '@tanstack/react-query'

import { getAvailabilityGetQueryKey } from 'src/api/endpoints/catalogue/catalogue'
import {
  getOpeningExceptionsGetAllQueryKey,
  getOpeningSchedulesGetAllQueryKey,
  getPublicOpeningHoursGetQueryKey,
} from 'src/api/endpoints/opening-hours/opening-hours'
import {
  getResourceClosuresGetAllQueryKey,
  getResourceClosuresGetImpactQueryKey,
} from 'src/api/endpoints/resource-closures/resource-closures'

// What each write changes besides its own list: the availability every booking surface reads, and the public card
// (centre hours and exceptions only; a closure is not on it).
export const useHoursRefresh = () => {
  const queryClient = useQueryClient()
  const invalidate = (...keys: (readonly unknown[])[]) => {
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
  }
  return {
    schedules: () => {
      invalidate(getOpeningSchedulesGetAllQueryKey(), getPublicOpeningHoursGetQueryKey(), getAvailabilityGetQueryKey())
    },
    exceptions: () => {
      invalidate(getOpeningExceptionsGetAllQueryKey(), getPublicOpeningHoursGetQueryKey(), getAvailabilityGetQueryKey())
    },
    closures: () => {
      invalidate(
        getResourceClosuresGetAllQueryKey(),
        getResourceClosuresGetImpactQueryKey(),
        getAvailabilityGetQueryKey(),
      )
    },
  }
}
