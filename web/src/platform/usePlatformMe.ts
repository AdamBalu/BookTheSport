import { useAuth } from 'react-oidc-context'

import { getPlatformMeGetQueryKey, usePlatformMeGet } from 'src/api/endpoints/platform/platform'

// One cache entry per signed-in subject, as useMe does for the centre app.
export const usePlatformMe = () => {
  const auth = useAuth()
  return usePlatformMeGet({
    query: { enabled: auth.isAuthenticated, queryKey: [...getPlatformMeGetQueryKey(), auth.user?.profile.sub] },
  })
}
