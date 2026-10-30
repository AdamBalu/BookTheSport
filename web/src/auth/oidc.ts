import { env } from 'src/config/env'

import { safeReturnTo } from './returnTo'
import { useSessionStore } from './session.store'
import { useTwoFactorStore } from './twoFactor.store'

import type { AuthProviderProps } from 'react-oidc-context'

let navigateAfterSignIn = (to: string) => {
  window.history.replaceState({}, '', to)
}

// The router registers itself here, so the callback navigates inside the app instead of only rewriting the URL.
export const setSignInNavigator = (navigate: (to: string) => void) => {
  navigateAfterSignIn = navigate
}

export const oidcConfig: AuthProviderProps = {
  authority: env.OIDC_AUTHORITY,
  client_id: env.OIDC_CLIENT_ID,
  redirect_uri: window.location.origin,
  onSigninCallback: (user) => {
    useTwoFactorStore.getState().reset()
    useSessionStore.getState().reset()
    navigateAfterSignIn(safeReturnTo(user?.state))
  },
}
