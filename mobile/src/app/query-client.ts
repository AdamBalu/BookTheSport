import { QueryClient } from '@tanstack/react-query'

// Tune per project via ADR, not ad hoc per query. offlineFirst: reads are served from the persisted cache offline.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false, networkMode: 'offlineFirst' },
  },
})
