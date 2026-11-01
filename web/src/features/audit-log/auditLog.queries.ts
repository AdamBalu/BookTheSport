import { hashKey } from '@tanstack/react-query'

import { getAuditLogGetAllQueryKey, useAuditLogGetAll } from 'src/api/endpoints/audit-log/audit-log'

import type { AuditLogFilterDto } from 'src/api/model'

const PAGE_SIZE = 50

// The page on screen stays until the next one is in, within one list only: old rows never stand under a new filter,
// unlike a search list, because this is a log. Nothing invalidates it from the writes it records, so every visit asks.
export const useAuditRows = (filter: AuditLogFilterDto, pageNumber: number) => {
  const list = { ...filter, pageSize: PAGE_SIZE }
  return useAuditLogGetAll(
    { ...list, pageNumber },
    {
      query: {
        staleTime: 0,
        retry: false,
        placeholderData: (previous, previousQuery) => {
          if (!previous || !previousQuery) return undefined
          const sameList = getAuditLogGetAllQueryKey({ ...list, pageNumber: previous.pageNumber })
          return hashKey(previousQuery.queryKey) === hashKey(sameList) ? previous : undefined
        },
      },
    },
  )
}
