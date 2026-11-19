import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useColorScheme } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { HOME_ROUTE, START_ROUTE } from 'src/app/routes'

import { useSessionStore } from './session.store'

// Read by the Keycloak theme (js/centre-look.js), so its pages show the mode chosen here.
const COLOR_MODE_PARAM = 'bts_color_mode'

export const useAuthActions = () => {
  const auth = useAuth()
  const { i18n } = useTranslation()
  const { mode } = useColorScheme()
  const queryClient = useQueryClient()
  const redirectArgs = (returnTo: string) => ({
    ui_locales: i18n.language,
    state: { returnTo },
    ...(mode === undefined ? {} : { extraQueryParams: { [COLOR_MODE_PARAM]: mode } }),
  })
  return {
    signIn: (returnTo = START_ROUTE) => auth.signinRedirect(redirectArgs(returnTo)),
    signUp: (returnTo = START_ROUTE) => auth.signinRedirect({ prompt: 'create', ...redirectArgs(returnTo) }),
    reauthenticate: (returnTo = START_ROUTE) => auth.signinRedirect({ prompt: 'login', ...redirectArgs(returnTo) }),
    // Always the password form, with the username filled in: a session of another account must not carry on unseen.
    signInAs: (username: string, returnTo = START_ROUTE) =>
      auth.signinRedirect({ prompt: 'login', login_hint: username, ...redirectArgs(returnTo) }),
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
