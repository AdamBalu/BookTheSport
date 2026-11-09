import { useEffect, useRef } from 'react'
import { useAuth } from 'react-oidc-context'

// Leaving for the sign-in page puts the auth state into "redirecting", which only a completed sign-in clears. A phone
// browser that brings the page back from its back-forward cache after the visitor pressed back restores that state as
// it was, and the page waits on a redirect that already happened. Such a page loads afresh instead; RequireSignIn then
// sees the entry that left for sign-in and moves on to the page before it.
export const useReloadAbandonedRedirect = () => {
  const auth = useAuth()
  const navigating = useRef(auth.activeNavigator)
  navigating.current = auth.activeNavigator
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && navigating.current !== undefined) window.location.reload()
    }
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])
}
