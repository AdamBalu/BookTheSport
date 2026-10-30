import {
  getBookingAvailabilityGetActivitiesQueryKey,
  getBookingAvailabilityGetDayQueryKey,
  getBookingAvailabilityGetDaysQueryKey,
  getBookingAvailabilityGetSlotsQueryKey,
} from 'src/api/endpoints/booking-availability/booking-availability'

import type { QueryClient } from '@tanstack/react-query'

// A hold, a release, a confirmation and a cancellation change the free time every picker read shows.
export const invalidateAvailability = (queryClient: QueryClient) => {
  for (const queryKey of [
    getBookingAvailabilityGetActivitiesQueryKey(),
    getBookingAvailabilityGetDaysQueryKey(),
    getBookingAvailabilityGetDayQueryKey(),
    getBookingAvailabilityGetSlotsQueryKey(),
  ])
    void queryClient.invalidateQueries({ queryKey })
}
