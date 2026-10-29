import { useAuth } from 'react-oidc-context'

import { getMeGetQueryKey, useMeGet } from 'src/api/endpoints/me/me'

// One cache entry per signed-in subject, so a different account never sees the previous one's data.
export const useMe = () => {
  const auth = useAuth()
  return useMeGet({
    query: { enabled: auth.isAuthenticated, queryKey: [...getMeGetQueryKey(), auth.user?.profile.sub] },
  })
}
