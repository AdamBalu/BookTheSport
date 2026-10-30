import { useAuth } from 'react-oidc-context'

import { getPlatformMeGetQueryKey, usePlatformMeGet } from 'src/api/endpoints/platform/platform'
import { isTransientError } from 'src/utils/apiError'

const RETRIES = 1

// A 4xx (not a platform administrator, no second factor) is an answer, not a hiccup: no retry.
const retryTransientErrors = (failureCount: number, error: unknown) => isTransientError(error) && failureCount < RETRIES

// One cache entry per signed-in subject, as useMe does for the centre app.
export const usePlatformMe = () => {
  const auth = useAuth()
  return usePlatformMeGet({
    query: {
      enabled: auth.isAuthenticated,
      queryKey: [...getPlatformMeGetQueryKey(), auth.user?.profile.sub],
      retry: retryTransientErrors,
    },
  })
}
