import { useInfiniteQuery } from '@tanstack/react-query'

import { getMyPaymentsGetAllQueryKey, myPaymentsGetAll } from 'src/api/endpoints/payments/payments'

const PAGE_SIZE = 20
const RENDER_POLL_MS = 5000

// "Načíst další" under the generated list key. A document is rendered after its commit, so the list asks again until
// the link can replace "Doklad se připravuje".
export const useMyPaymentPages = () =>
  useInfiniteQuery({
    queryKey: [...getMyPaymentsGetAllQueryKey({ pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) => myPaymentsGetAll({ pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
    refetchInterval: ({ state }) =>
      state.data?.pages.some(({ data }) => data.some(({ documents }) => documents.some(({ ready }) => !ready)))
        ? RENDER_POLL_MS
        : false,
  })
