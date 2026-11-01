import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerBookingsGetAllQueryKey,
  getCustomerCardGetQueryKey,
  getCustomerDuplicatesGetAllQueryKey,
  getCustomerListGetAllQueryKey,
  getCustomerSearchFindQueryKey,
} from 'src/api/endpoints/customer-desk/customer-desk'
import { getReceptionHoldingsGetOfCustomerQueryKey } from 'src/api/endpoints/holdings/holdings'
import {
  getCalendarGetDayQueryKey,
  getCalendarGetDayStampQueryKey,
  getCalendarGetWeekQueryKey,
  getCalendarGetWeekStampQueryKey,
} from 'src/api/endpoints/reception-calendar/reception-calendar'

// A desk booking (created, or refused because the time was just taken) re-reads every view of the calendar and of
// the customer it was for: the day and week grids and stamps, the card and its bookings and holdings (a use back on a
// pass), the search hits and list rows (next booking, a new walk-in profile) and the duplicate pairs (a walk-in's phone).
export const useDeskBookingRefresh = () => {
  const queryClient = useQueryClient()
  return (customerId: string | null) => {
    for (const queryKey of [
      getCalendarGetDayQueryKey(),
      getCalendarGetDayStampQueryKey(),
      getCalendarGetWeekQueryKey(),
      getCalendarGetWeekStampQueryKey(),
      getCustomerSearchFindQueryKey().slice(0, 2),
      getCustomerListGetAllQueryKey().slice(0, 2),
      getCustomerDuplicatesGetAllQueryKey(),
      ...(customerId === null
        ? []
        : [
            getCustomerCardGetQueryKey(customerId),
            getCustomerBookingsGetAllQueryKey(customerId),
            getReceptionHoldingsGetOfCustomerQueryKey(customerId),
          ]),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}
