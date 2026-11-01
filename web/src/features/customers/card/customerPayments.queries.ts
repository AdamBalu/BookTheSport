import { useInfiniteQuery } from '@tanstack/react-query'

import { customerPaymentsGetAll, getCustomerPaymentsGetAllQueryKey } from 'src/api/endpoints/payments/payments'
import { nextPageOf } from 'src/utils/paging'

const PAGE_SIZE = 10

// "Načíst další" under the card's "Platby", under the generated key; platform support reads no money.
export const useCustomerPayments = (customerId: string, enabled: boolean) => {
  const params = { pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getCustomerPaymentsGetAllQueryKey(customerId, params), 'pages'],
    queryFn: ({ pageParam, signal }) =>
      customerPaymentsGetAll(customerId, { ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
    enabled,
  })
}
