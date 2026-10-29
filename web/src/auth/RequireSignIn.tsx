import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useAuth } from 'react-oidc-context'
import { useLocation } from 'react-router'

import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { returnPath } from './returnTo'
import { SignInFailedView } from './SignInFailedView'
import { useAuthActions } from './useAuthActions'

// The redirect starts in an effect, never during render; the ref keeps a re-render from starting a second one.
// A failed callback (auth.error) or a redirect that cannot start shows a retry instead of redirecting again.
export const RequireSignIn = ({ children }: { children: ReactNode }) => {
  const auth = useAuth()
  const { signIn } = useAuthActions()
  const { pathname, search } = useLocation()
  const started = useRef(false)
  const [redirectFailed, setRedirectFailed] = useState(false)
  const target = returnPath(pathname, search)
  const guest = !auth.isLoading && !auth.isAuthenticated && auth.error === undefined

  useEffect(() => {
    if (!guest || started.current) return
    started.current = true
    signIn(target).catch(() => {
      setRedirectFailed(true)
    })
  }, [guest, signIn, target])

  if (auth.isAuthenticated) return <>{children}</>
  if (auth.error !== undefined || redirectFailed) return <SignInFailedView returnTo={target} />
  return <FullPageSpinner />
}
