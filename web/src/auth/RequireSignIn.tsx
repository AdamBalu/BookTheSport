import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useAuth } from 'react-oidc-context'
import { useLocation } from 'react-router'

import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { returnPath } from './returnTo'
import { useSessionStore } from './session.store'
import { SignInFailedView } from './SignInFailedView'
import { useAuthActions } from './useAuthActions'

// The redirect starts in an effect, never during render; the ref keeps a re-render from starting a second one.
// A failed callback (auth.error) or a redirect that cannot start shows a retry instead of redirecting again. A session
// the api stopped accepting comes back here signed out: one redirect, and a sign-in action if it ends again right after.
export const RequireSignIn = ({ children }: { children: ReactNode }) => {
  const auth = useAuth()
  const { signIn } = useAuthActions()
  const { pathname, search } = useLocation()
  const started = useRef(false)
  const [redirectFailed, setRedirectFailed] = useState(false)
  const sessionEnded = useSessionStore((s) => s.ended)
  const target = returnPath(pathname, search)
  // The failed silent renewal before a session ends leaves auth.error behind; it is not a failed callback.
  const callbackFailed = auth.error !== undefined && sessionEnded === null
  const guest = !auth.isLoading && !auth.isAuthenticated && !callbackFailed && sessionEnded !== 'signedOut'

  useEffect(() => {
    if (!guest || started.current) return
    started.current = true
    signIn(target).catch(() => {
      setRedirectFailed(true)
    })
  }, [guest, signIn, target])

  if (auth.isAuthenticated) return <>{children}</>
  if (sessionEnded === 'signedOut') return <SignInFailedView reason="sessionEnded" returnTo={target} />
  if (callbackFailed || redirectFailed) return <SignInFailedView returnTo={target} />
  return <FullPageSpinner />
}
