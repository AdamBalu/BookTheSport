import { type ReactNode, useEffect } from 'react'
import { useAuth } from 'react-oidc-context'

import { setAccessTokenProvider } from 'src/common/http'

// Binds the current access token into the shared http instance. The effect runs after the children's effects,
// which is early enough: axios runs request interceptors asynchronously, after the commit.
export const AxiosAuthBinder = ({ children }: { children: ReactNode }) => {
  const accessToken = useAuth().user?.access_token
  useEffect(() => {
    setAccessTokenProvider(() => accessToken)
  }, [accessToken])
  return <>{children}</>
}
