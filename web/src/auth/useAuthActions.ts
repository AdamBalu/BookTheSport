import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useQueryClient } from '@tanstack/react-query'

import { HOME_ROUTE, START_ROUTE } from 'src/app/routes'

import { useSessionStore } from './session.store'

export const useAuthActions = () => {
  const auth = useAuth()
  const { i18n } = useTranslation()
  const queryClient = useQueryClient()
  return {
    signIn: (returnTo = START_ROUTE) => auth.signinRedirect({ ui_locales: i18n.language, state: { returnTo } }),
    signUp: (returnTo = START_ROUTE) =>
      auth.signinRedirect({ prompt: 'create', ui_locales: i18n.language, state: { returnTo } }),
    reauthenticate: (returnTo = START_ROUTE) =>
      auth.signinRedirect({ prompt: 'login', ui_locales: i18n.language, state: { returnTo } }),
    signOut: async (returnTo = HOME_ROUTE) => {
      queryClient.clear()
      await auth.signoutRedirect({ post_logout_redirect_uri: `${window.location.origin}${returnTo}` })
    },
    // No trip to the identity service, for when it is failing. The caller leaves the signed-in page first, and the
    // ended session keeps RequireSignIn from sending anyone to sign-in meanwhile.
    signOutHere: async (leavePage: () => void | Promise<void>) => {
      useSessionStore.getState().end('signedOut')
      await leavePage()
      queryClient.clear()
      await auth.removeUser()
    },
  }
}
