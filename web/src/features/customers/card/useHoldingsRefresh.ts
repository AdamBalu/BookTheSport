import { useQueryClient } from '@tanstack/react-query'

import {
  getReceptionHoldingsGetImportedVouchersQueryKey,
  getReceptionHoldingsGetOfCustomerQueryKey,
} from 'src/api/endpoints/holdings/holdings'
import { useCreditRefresh } from 'src/components/credit/useCreditRefresh'

// A holding changed at the desk: what the customer holds, and with a void the money and the credit behind it.
// A voucher from the old system is nobody's: its list is what changes.
export const useHoldingsRefresh = (customerId: string | null) => {
  const queryClient = useQueryClient()
  const refreshCredit = useCreditRefresh(customerId ?? '')
  return () => {
    if (customerId === null) {
      void queryClient.invalidateQueries({ queryKey: getReceptionHoldingsGetImportedVouchersQueryKey() })
      return
    }
    void queryClient.invalidateQueries({ queryKey: getReceptionHoldingsGetOfCustomerQueryKey(customerId) })
    refreshCredit()
  }
}
