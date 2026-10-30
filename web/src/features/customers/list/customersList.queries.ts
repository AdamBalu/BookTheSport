import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'

import { customerListGetAll, getCustomerListGetAllQueryKey } from 'src/api/endpoints/customer-desk/customer-desk'

import type { CustomerListQueryDto } from 'src/api/model'

const LIST_PAGE_SIZE = 50

type ListFilter = Pick<CustomerListQueryDto, 'q' | 'groupId'>

// "Načíst další" (G-L1): pages of 50 under the generated list key, so a desk write's `['POST', '/customers/list']`
// prefix refreshes every page read; a new filter keeps the previous rows on screen until its first page is in.
export const useCustomerRows = ({ q, groupId }: ListFilter) => {
  const filter = { q, groupId, pageSize: LIST_PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getCustomerListGetAllQueryKey(filter), 'pages'],
    queryFn: ({ pageParam, signal }) => customerListGetAll({ ...filter, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
    placeholderData: keepPreviousData,
    retry: false,
  })
}
