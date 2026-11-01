import { useQueryClient } from '@tanstack/react-query'

import { getCustomerCreditGetEntriesQueryKey, getCustomerCreditGetQueryKey } from 'src/api/endpoints/credit/credit'
import { getReceptionHoldingsGetOfCustomerQueryKey } from 'src/api/endpoints/holdings/holdings'
import {
  getCustomerPaymentsGetAllQueryKey,
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetDueQueryKey,
  getDeskPaymentsGetOpenItemsQueryKey,
} from 'src/api/endpoints/payments/payments'
import { useDeskBookingRefresh } from 'src/components/booking-fees/useDeskBookingRefresh'
import { usePanelRefresh } from 'src/components/booking-fees/usePanelRefresh'

// Money recorded: what is due, the day's payments, every panel it paid or was opened from, the calendar and the
// customer with what they hold.
export const useTakePaymentRefresh = () => {
  const queryClient = useQueryClient()
  const { reload } = usePanelRefresh()
  const refresh = useDeskBookingRefresh()
  return (bookingIds: readonly string[], customerId: string | null) => {
    for (const queryKey of [
      getDeskPaymentsGetDueQueryKey(),
      getDeskPaymentsGetOpenItemsQueryKey(),
      getDailyPaymentsGetQueryKey(),
      ...(customerId === null
        ? []
        : [
            getCustomerCreditGetQueryKey(customerId),
            getCustomerCreditGetEntriesQueryKey(customerId),
            getCustomerPaymentsGetAllQueryKey(customerId),
            getReceptionHoldingsGetOfCustomerQueryKey(customerId),
          ]),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
    for (const bookingId of new Set(bookingIds)) reload(bookingId)
    refresh(customerId)
  }
}
