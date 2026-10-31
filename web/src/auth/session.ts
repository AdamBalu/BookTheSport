import { HOME_ROUTE } from 'src/app/routes'
import { setAccessTokenProvider } from 'src/common/http'

import { useSessionStore } from './session.store'

import type { AuthContextProps } from 'react-oidc-context'

const ENDED_AT_KEY = 'bts-session-ended-at'
// Long enough for a round trip through the sign-in page; a session that ends again within it gets no second redirect.
const REDIRECT_GUARD_MS = 5 * 60 * 1000

// Survives the sign-in redirect (same tab); storage may be unavailable, which only drops the loop guard.
const endedRecently = () => {
  try {
    const endedAt = Number(window.sessionStorage.getItem(ENDED_AT_KEY))
    return endedAt > 0 && Date.now() - endedAt < REDIRECT_GUARD_MS
  } catch {
    return false
  }
}

const rememberEnd = () => {
  try {
    window.sessionStorage.setItem(ENDED_AT_KEY, String(Date.now()))
  } catch {
    // The guard is best effort.
  }
}

let renewal: Promise<string | null> | null = null

// What the shared http instance does when the api answers 401 to a signed-in request (design: session gone server-side).
export const sessionRecovery = (auth: AuthContextProps) => ({
  // One silent renewal (the refresh token) shared by every request that failed meanwhile.
  renew: () => {
    renewal ??= auth
      .signinSilent()
      .then(
        (user) => {
          const token = user?.access_token ?? null
          if (token) setAccessTokenProvider(() => token)
          return token
        },
        () => null,
      )
      .finally(() => {
        renewal = null
      })
    return renewal
  },
  // Drop the local user: RequireSignIn then redirects to sign-in, a public page simply shows the guest.
  end: async () => {
    const session = useSessionStore.getState()
    if (session.ended === null) {
      const again = endedRecently()
      if (!again) rememberEnd()
      session.end(again ? 'signedOut' : 'redirect')
    }
    await auth.removeUser()
  },
  // This login is being deleted: a real sign-out to the centre's home, once, however many requests were refused.
  leave: async () => {
    const session = useSessionStore.getState()
    if (session.ended !== null) return
    session.end('signedOut')
    await auth.signoutRedirect({ post_logout_redirect_uri: `${window.location.origin}${HOME_ROUTE}` })
  },
})
