import { useQueryClient } from '@tanstack/react-query'

import { getWalletGetEntriesQueryKey, getWalletGetWalletQueryKey } from 'src/api/endpoints/credit/credit'
import { getMyBookingsGetAllQueryKey, getMyOrdersGetAllQueryKey } from 'src/api/endpoints/my-bookings/my-bookings'
import { getMyPaymentsGetAllQueryKey } from 'src/api/endpoints/payments/payments'
import { invalidateAvailability } from 'src/common/invalidateAvailability'

// Everything a change of the balance or the debt shows on: the wallet, its entries, the bookings' debt badges, "Moje
// platby", and the block on the booking page.
export const useWalletRefresh = () => {
  const queryClient = useQueryClient()
  return {
    refreshWallet: () => {
      void queryClient.invalidateQueries({ queryKey: getWalletGetWalletQueryKey() })
    },
    refreshMoney: () => {
      for (const queryKey of [
        getWalletGetWalletQueryKey(),
        getWalletGetEntriesQueryKey(),
        getMyBookingsGetAllQueryKey(),
        getMyOrdersGetAllQueryKey(),
        getMyPaymentsGetAllQueryKey(),
      ])
        void queryClient.invalidateQueries({ queryKey })
      invalidateAvailability(queryClient)
    },
  }
}
