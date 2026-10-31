import { useQueryClient } from '@tanstack/react-query'

import {
  getCheckInGetArrivalsQueryKey,
  getCheckInGetUnresolvedCardsQueryKey,
} from 'src/api/endpoints/check-in/check-in'
import {
  getCustomerBookingsGetAllQueryKey,
  getCustomerCardGetQueryKey,
} from 'src/api/endpoints/customer-desk/customer-desk'
import {
  getReceptionBookingsGetQueryKey,
  getReceptionBookingsSummaryQueryKey,
} from 'src/api/endpoints/reception-bookings/reception-bookings'
import {
  getCalendarGetDayQueryKey,
  getCalendarGetDayStampQueryKey,
  getCalendarGetWeekQueryKey,
  getCalendarGetWeekStampQueryKey,
} from 'src/api/endpoints/reception-calendar/reception-calendar'

// A check-in or its undo re-reads every view that shows the bookings: the arrivals (every filter), the cards to resolve,
// the calendar's grids, panels and hover cards, and the customer's card with its bookings.
export const useCheckInRefresh = () => {
  const queryClient = useQueryClient()
  return (bookingIds: readonly string[], customerId: string | null) => {
    for (const queryKey of [
      getCheckInGetArrivalsQueryKey(),
      getCheckInGetUnresolvedCardsQueryKey(),
      getCalendarGetDayQueryKey(),
      getCalendarGetDayStampQueryKey(),
      getCalendarGetWeekQueryKey(),
      getCalendarGetWeekStampQueryKey(),
      ...bookingIds.flatMap((id) => [getReceptionBookingsGetQueryKey(id), getReceptionBookingsSummaryQueryKey(id)]),
      ...(customerId === null
        ? []
        : [getCustomerCardGetQueryKey(customerId), getCustomerBookingsGetAllQueryKey(customerId)]),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}
