import { type ReactNode, useEffect } from 'react'
import { useAuth } from 'react-oidc-context'

import { setAccessTokenProvider, setSessionRecovery } from 'src/common/http'

import { sessionRecovery } from './session'
import { useReloadAbandonedRedirect } from './useReloadAbandonedRedirect'

// Binds the current access token, and what to do when the api rejects it, into the shared http instance. The effects
// run after the children's effects, which is early enough: axios runs request interceptors asynchronously, after the
// commit. It also recovers a page the browser restored mid-way to the sign-in page.
export const AxiosAuthBinder = ({ children }: { children: ReactNode }) => {
  const auth = useAuth()
  useReloadAbandonedRedirect()
  const accessToken = auth.user?.access_token
  useEffect(() => {
    setAccessTokenProvider(() => accessToken)
  }, [accessToken])
  useEffect(() => {
    setSessionRecovery(sessionRecovery(auth))
  }, [auth])
  return <>{children}</>
}
