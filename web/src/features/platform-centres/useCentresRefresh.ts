import { useQueryClient } from '@tanstack/react-query'

import {
  getPlatformCentresGetAllQueryKey,
  getPlatformCentresGetSummaryQueryKey,
} from 'src/api/endpoints/platform/platform'

// A create, suspension or invitation re-reads every list page and filter and the stat tiles.
export const useCentresRefresh = () => {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: getPlatformCentresGetAllQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getPlatformCentresGetSummaryQueryKey() })
  }
}
