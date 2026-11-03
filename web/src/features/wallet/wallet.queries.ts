import { useInfiniteQuery } from '@tanstack/react-query'

import { getWalletGetEntriesQueryKey, walletGetEntries } from 'src/api/endpoints/credit/credit'
import { useMyBookingsGetAll } from 'src/api/endpoints/my-bookings/my-bookings'

const PAGE_SIZE = 10
const DEBT_READ = 100

// "Načíst další" (G-KC1) under the generated list key, so invalidating `getWalletGetEntriesQueryKey()` refreshes all.
export const useWalletEntryPages = () =>
  useInfiniteQuery({
    queryKey: [...getWalletGetEntriesQueryKey({ pageSize: PAGE_SIZE }), 'pages'],
    queryFn: ({ pageParam, signal }) => walletGetEntries({ pageSize: PAGE_SIZE, pageNumber: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.pageNumber + 1 < page.pageCount ? page.pageNumber + 1 : undefined),
  })

// What the debt is made of, for its notice and its rows (G-KC1): each booking's share of `debtMinor`, from the customer's
// latest past bookings. A debt on no booking has no row to name it.
export const useDebtBookings = (enabled: boolean) => {
  const bookings = useMyBookingsGetAll({ scope: 'past', pageSize: DEBT_READ }, { query: { enabled } })
  return (bookings.data?.data ?? []).filter(({ owedMinor }) => owedMinor > 0)
}
