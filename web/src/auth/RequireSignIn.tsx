import { type ReactNode, useEffect, useRef } from 'react'
import { useAuth } from 'react-oidc-context'
import { useLocation } from 'react-router'

import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { useAuthActions } from './useAuthActions'

// The redirect starts in an effect, never during render; the ref keeps a re-render from starting a second one.
export const RequireSignIn = ({ children }: { children: ReactNode }) => {
  const auth = useAuth()
  const { signIn } = useAuthActions()
  const { pathname, search } = useLocation()
  const started = useRef(false)
  const guest = !auth.isLoading && !auth.isAuthenticated

  useEffect(() => {
    if (!guest || started.current) return
    started.current = true
    void signIn(`${pathname}${search}`)
  }, [guest, signIn, pathname, search])

  if (!auth.isAuthenticated) return <FullPageSpinner />
  return <>{children}</>
}
