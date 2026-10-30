import { useQueryClient } from '@tanstack/react-query'

import {
  getPlatformCentresGetAllQueryKey,
  getPlatformCentresGetSummaryQueryKey,
} from 'src/api/endpoints/platform/platform'

// A create, suspension, invitation or restore re-reads every list page and filter and the stat tiles; the promise
// settles once both are fresh.
export const useCentresRefresh = () => {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: getPlatformCentresGetAllQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getPlatformCentresGetSummaryQueryKey() }),
    ])
}
