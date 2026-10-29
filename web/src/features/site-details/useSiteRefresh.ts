import { useQueryClient } from '@tanstack/react-query'

import { getPublicSiteGetQueryKey, getSiteGetQueryKey } from 'src/api/endpoints/site/site'

// A details or photo change re-reads the admin site and the public page that shows it.
export const useSiteRefresh = () => {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: getSiteGetQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getPublicSiteGetQueryKey() })
  }
}
