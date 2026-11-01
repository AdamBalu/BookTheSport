import { useQueries } from '@tanstack/react-query'

import {
  getReceptionBookingsGetQueryKey,
  receptionBookingsGet,
} from 'src/api/endpoints/reception-bookings/reception-bookings'

import type { BookingStatus, DeskPaymentDto } from 'src/api/model'

// A booking in one of these is still running: what is returned from it is outstanding again (design §2.7).
const RUNNING = new Set<BookingStatus>(['confirmed_unpaid', 'confirmed_paid', 'checked_in'])

export const useBookingStillRuns = (payment: DeskPaymentDto) => {
  const ids = [...new Set(payment.parts.flatMap(({ bookingId }) => (bookingId === null ? [] : [bookingId])))]
  const reads = useQueries({
    queries: ids.map((bookingId) => ({
      queryKey: getReceptionBookingsGetQueryKey(bookingId),
      queryFn: ({ signal }: { signal: AbortSignal }) => receptionBookingsGet(bookingId, signal),
    })),
  })
  return reads.some(({ data }) => data !== undefined && RUNNING.has(data.status))
}
