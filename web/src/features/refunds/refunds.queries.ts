import { useInfiniteQuery } from '@tanstack/react-query'

import { getRefundsQueueGetAllQueryKey, refundsQueueGetAll } from 'src/api/endpoints/payments/payments'
import { nextPageOf } from 'src/utils/paging'

import type { RefundSection } from 'src/api/model'

const PAGE_SIZE = 50

export const useRefundRows = (section: RefundSection) => {
  const params = { section, pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getRefundsQueueGetAllQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => refundsQueueGetAll({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
    retry: false,
  })
}
