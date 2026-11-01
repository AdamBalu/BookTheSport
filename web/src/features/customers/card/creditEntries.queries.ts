import { useInfiniteQuery } from '@tanstack/react-query'

import { customerCreditGetEntries, getCustomerCreditGetEntriesQueryKey } from 'src/api/endpoints/credit/credit'
import { nextPageOf } from 'src/utils/paging'

const PAGE_SIZE = 20

// "Načíst další" in the credit drawer, under the generated key; read only while the drawer is open.
export const useCreditEntries = (customerId: string, enabled: boolean) => {
  const params = { pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getCustomerCreditGetEntriesQueryKey(customerId, params), 'pages'],
    queryFn: ({ pageParam, signal }) =>
      customerCreditGetEntries(customerId, { ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
    enabled,
  })
}
