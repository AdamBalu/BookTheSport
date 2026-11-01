import { useQueryClient } from '@tanstack/react-query'

import { getReceptionHoldingsGetOfCustomerQueryKey } from 'src/api/endpoints/holdings/holdings'
import { useCreditRefresh } from 'src/components/credit/useCreditRefresh'

// A holding changed at the desk: what the customer holds, and with a void the money and the credit behind it.
export const useHoldingsRefresh = (customerId: string) => {
  const queryClient = useQueryClient()
  const refreshCredit = useCreditRefresh(customerId)
  return () => {
    void queryClient.invalidateQueries({ queryKey: getReceptionHoldingsGetOfCustomerQueryKey(customerId) })
    refreshCredit()
  }
}
