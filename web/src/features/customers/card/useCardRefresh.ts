import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerBookingsGetAllQueryKey,
  getCustomerCardGetQueryKey,
  getCustomerDuplicatesGetAllQueryKey,
  getCustomerListGetAllQueryKey,
  getCustomerSearchFindQueryKey,
} from 'src/api/endpoints/customer-desk/customer-desk'

// A desk write re-reads the card and what shows the same customer elsewhere: the search hits and list rows (badges,
// standing, contact), the duplicate pairs (a phone change) and the booking history (the same reader).
export const useCardRefresh = (customerId: string) => {
  const queryClient = useQueryClient()
  return () => {
    for (const queryKey of [
      getCustomerCardGetQueryKey(customerId),
      getCustomerBookingsGetAllQueryKey(customerId),
      getCustomerSearchFindQueryKey().slice(0, 2),
      getCustomerListGetAllQueryKey().slice(0, 2),
      getCustomerDuplicatesGetAllQueryKey(),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}
