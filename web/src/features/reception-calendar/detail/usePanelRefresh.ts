import { useQueryClient } from '@tanstack/react-query'

import {
  getReceptionBookingsGetQueryKey,
  getReceptionBookingsSummaryQueryKey,
} from 'src/api/endpoints/reception-bookings/reception-bookings'

import { useDeskBookingRefresh } from '../new/useDeskBookingRefresh'

import type { ReceptionBookingDto } from 'src/api/model'

// After a write from the panel or a refused one: the panel and hover card of the booking, then every view of the
// calendar and of its customer (their debt, limit and bookings).
export const usePanelRefresh = () => {
  const queryClient = useQueryClient()
  const refresh = useDeskBookingRefresh()
  const invalidateSummary = (bookingId: string) => {
    void queryClient.invalidateQueries({ queryKey: getReceptionBookingsSummaryQueryKey(bookingId) })
  }
  return {
    // A write answered with the new panel: it is shown as answered, without another read.
    written: (booking: ReceptionBookingDto) => {
      queryClient.setQueryData(getReceptionBookingsGetQueryKey(booking.id), booking)
      invalidateSummary(booking.id)
      refresh(booking.customer.id)
    },
    // A refused write: what was shown is stale, read it again.
    reload: (bookingId: string) => {
      void queryClient.invalidateQueries({ queryKey: getReceptionBookingsGetQueryKey(bookingId) })
      invalidateSummary(bookingId)
      refresh(null)
    },
  }
}
