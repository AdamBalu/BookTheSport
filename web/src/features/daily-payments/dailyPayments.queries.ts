import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'

import {
  dailyPaymentsGet,
  deskPaymentsGetOpenItems,
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetOpenItemsQueryKey,
} from 'src/api/endpoints/payments/payments'
import { nextPageOf } from 'src/utils/paging'

const PAGE_SIZE = 50

// One day: rows page by page; the lists come with every page, always the whole day's.
export const useDailyDay = (date: string, staffMemberId: string | null) => {
  const params = { date, ...(staffMemberId !== null && { staffMemberId }), pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getDailyPaymentsGetQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => dailyPaymentsGet({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: ({ rows }) => nextPageOf(rows),
    retry: false,
  })
}

export const useOpenItems = () => {
  const params = { pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getDeskPaymentsGetOpenItemsQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => deskPaymentsGetOpenItems({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
    retry: false,
  })
}

// What a payment or a write-off changes on this screen.
export const useMoneyRefresh = () => {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: getDailyPaymentsGetQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getDeskPaymentsGetOpenItemsQueryKey() })
  }
}
