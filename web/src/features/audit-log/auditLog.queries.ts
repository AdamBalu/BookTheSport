import { useEffect } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'

import { auditLogGetAll, getAuditLogGetAllQueryKey } from 'src/api/endpoints/audit-log/audit-log'

import type { AuditLogFilterDto, AuditLogRowDto } from 'src/api/model'

const PAGE_SIZE = 50

type AuditListPlace = { visit: string; pages: number }

// "Načíst další": pages under the generated key, so a new filter is a new list from its first page and an answer for
// the old one lands in its own cache entry. Old rows never stand under a new filter, unlike a search list: this is a log.
// The visit in the key keeps a fresh visit from opening on the pages an earlier one left in the cache.
export const useAuditRows = (filter: AuditLogFilterDto, { visit, pages }: AuditListPlace) => {
  const params = { ...filter, pageSize: PAGE_SIZE }
  const rows = useInfiniteQuery({
    queryKey: [...getAuditLogGetAllQueryKey(params), 'pages', visit],
    queryFn: ({ pageParam, signal }) => auditLogGetAll({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
    retry: false,
  })
  // A return the cache no longer holds has no event to load from: it walks back to the page it left, one at a time.
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = rows
  const loaded = rows.data?.pages.length ?? 0
  useEffect(() => {
    if (loaded > 0 && loaded < pages && hasNextPage && !isFetching && !isFetchNextPageError)
      void fetchNextPage({ cancelRefetch: false })
  }, [loaded, pages, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage])
  return rows
}

// A row inserted between two pages shifts the offset by one, so a page may repeat a row (design §6).
export const distinctRows = (pages: readonly { data: AuditLogRowDto[] }[]) => [
  ...new Map(pages.flatMap((page) => page.data).map((row) => [row.id, row])).values(),
]
