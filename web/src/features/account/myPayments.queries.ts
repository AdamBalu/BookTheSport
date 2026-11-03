import { useInfiniteQuery } from '@tanstack/react-query'

import {
  getMyImportedDocumentsGetAllQueryKey,
  getMyPaymentsGetAllQueryKey,
  myImportedDocumentsGetAll,
  myPaymentsGetAll,
} from 'src/api/endpoints/payments/payments'
import { nextPageOf } from 'src/utils/paging'

const PAGE_SIZE = 20

// "Načíst další" under the generated list key.
export const useMyPaymentPages = () =>
  useInfiniteQuery({
    queryKey: [...getMyPaymentsGetAllQueryKey({ pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) => myPaymentsGetAll({ pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
  })

// The documents the old system issued, under the payments.
export const useMyImportedDocumentPages = () =>
  useInfiniteQuery({
    queryKey: [...getMyImportedDocumentsGetAllQueryKey({ pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) =>
      myImportedDocumentsGetAll({ pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: nextPageOf,
  })
