import { distinctPaged } from 'src/utils/paging'

import type { BillingDocumentDto } from 'src/api/model'

type Pages<T> = {
  data?: { pages: { data: T[] }[] }
  hasNextPage: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => Promise<unknown>
}

// The old system's documents were issued before the centre came over, so they read under the payments: shown once every
// payment page is in, and "Načíst další" pages the payments first, then them.
export const importedAfterPayments = <P>(
  payments: Pages<P>,
  imported: Pages<BillingDocumentDto>,
): {
  documents: BillingDocumentDto[]
  hasNextPage: boolean
  isFetchingNextPage: boolean
  fetchNextPage: () => Promise<unknown>
} => {
  const next = payments.hasNextPage ? payments : imported
  return {
    documents: payments.hasNextPage
      ? []
      : distinctPaged(imported.data?.pages.map((page) => page.data) ?? [], (row) => row.id),
    hasNextPage: next.hasNextPage,
    isFetchingNextPage: payments.isFetchingNextPage || imported.isFetchingNextPage,
    fetchNextPage: () => next.fetchNextPage(),
  }
}
