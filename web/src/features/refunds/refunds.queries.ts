import { useInfiniteQuery } from '@tanstack/react-query'

import { getRefundsQueueGetAllQueryKey, refundsQueueGetAll } from 'src/api/endpoints/payments/payments'
import { nextPageOf } from 'src/utils/paging'

import type { RefundStatus } from 'src/api/model'

const PAGE_SIZE = 50

// "Ke kontrole" comes first: what needs a person (G-P4).
export const CHECK_STATUSES: RefundStatus[] = ['needs_check', 'failed']
export const OTHER_STATUSES: RefundStatus[] = ['pending', 'sending', 'accepted']

export const useRefundRows = (status: RefundStatus[]) => {
  const params = { status, pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getRefundsQueueGetAllQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => refundsQueueGetAll({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
    retry: false,
  })
}
