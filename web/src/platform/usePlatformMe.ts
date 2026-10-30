import { useAuth } from 'react-oidc-context'

import { getPlatformMeGetQueryKey, usePlatformMeGet } from 'src/api/endpoints/platform/platform'
import { apiErrorStatus } from 'src/utils/apiError'

const FIRST_SERVER_ERROR = 500
const RETRIES = 1

// A 4xx (not a platform administrator, no second factor) is an answer, not a hiccup: no retry.
const retryServerErrors = (failureCount: number, error: unknown) => {
  const status = apiErrorStatus(error)
  return (status === null || status >= FIRST_SERVER_ERROR) && failureCount < RETRIES
}

// One cache entry per signed-in subject, as useMe does for the centre app.
export const usePlatformMe = () => {
  const auth = useAuth()
  return usePlatformMeGet({
    query: {
      enabled: auth.isAuthenticated,
      queryKey: [...getPlatformMeGetQueryKey(), auth.user?.profile.sub],
      retry: retryServerErrors,
    },
  })
}
