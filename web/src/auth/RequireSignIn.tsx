import { type ReactNode, useEffect, useReducer, useRef, useState } from 'react'
import { useAuth } from 'react-oidc-context'
import { useLocation, useNavigate } from 'react-router'

import { HOME_ROUTE } from 'src/app/routes'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { returnPath } from './returnTo'
import { useSessionStore } from './session.store'
import { clearSignInStarted, markSignInStarted, signInStartedHere } from './signInEntry'
import { SignInFailedView } from './SignInFailedView'
import { useAuthActions } from './useAuthActions'

// The redirect starts in an effect, never during render; the ref keeps a re-render from starting a second one.
// A failed callback (auth.error) or a redirect that cannot start shows a retry instead of redirecting again. A session
// the api stopped accepting comes back here signed out: one redirect, and a sign-in action if it ends again right after.
// Going back from the sign-in page returns to the entry that left for it, reloaded or restored from the back-forward
// cache as it was: the visitor declined to sign in, so they move on to the page before it instead of being sent back.
export const RequireSignIn = ({ children }: { children: ReactNode }) => {
  const auth = useAuth()
  const { signIn } = useAuthActions()
  const navigate = useNavigate()
  const { pathname, search, key } = useLocation()
  const started = useRef<string | null>(null)
  const [redirectFailed, setRedirectFailed] = useState(false)
  const [, noticeRestore] = useReducer((restores: number) => restores + 1, 0)
  const sessionEnded = useSessionStore((s) => s.ended)
  const target = returnPath(pathname, search)
  // The failed silent renewal before a session ends leaves auth.error behind; it is not a failed callback.
  const callbackFailed = auth.error !== undefined && sessionEnded === null
  const guest = !auth.isLoading && !auth.isAuthenticated && !callbackFailed && sessionEnded !== 'signedOut'

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !signInStartedHere()) return
      started.current = null
      noticeRestore()
    }
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  useEffect(() => {
    if (!guest || started.current === key) return
    started.current = key
    if (signInStartedHere()) {
      clearSignInStarted()
      // The router's first entry has no page of ours behind it.
      void (key === 'default' ? navigate(HOME_ROUTE, { replace: true }) : navigate(-1))
      return
    }
    markSignInStarted()
    signIn(target).catch(() => {
      clearSignInStarted()
      setRedirectFailed(true)
    })
  }, [guest, key, navigate, signIn, target])

  if (auth.isAuthenticated) return <>{children}</>
  if (sessionEnded === 'signedOut') return <SignInFailedView reason="sessionEnded" returnTo={target} />
  if (callbackFailed || redirectFailed) return <SignInFailedView returnTo={target} />
  return <FullPageSpinner />
}
