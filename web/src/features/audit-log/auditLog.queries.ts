import { useInfiniteQuery } from '@tanstack/react-query'

import { auditLogGetAll, getAuditLogGetAllQueryKey } from 'src/api/endpoints/audit-log/audit-log'

import type { AuditLogFilterDto, AuditLogRowDto } from 'src/api/model'

const PAGE_SIZE = 50

// "Načíst další": pages under the generated key, so a new filter is a new list from its first page and an answer for
// the old one lands in its own cache entry. Old rows never stand under a new filter, unlike a search list: this is a log.
export const useAuditRows = (filter: AuditLogFilterDto) => {
  const params = { ...filter, pageSize: PAGE_SIZE }
  return useInfiniteQuery({
    queryKey: [...getAuditLogGetAllQueryKey(params), 'pages'],
    queryFn: ({ pageParam, signal }) => auditLogGetAll({ ...params, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
    retry: false,
  })
}

// A row inserted between two pages shifts the offset by one, so a page may repeat a row (design §6).
export const distinctRows = (pages: readonly { data: AuditLogRowDto[] }[]) => [
  ...new Map(pages.flatMap((page) => page.data).map((row) => [row.id, row])).values(),
]
