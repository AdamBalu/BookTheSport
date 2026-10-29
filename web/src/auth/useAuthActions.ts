import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useQueryClient } from '@tanstack/react-query'

export const useAuthActions = () => {
  const auth = useAuth()
  const { i18n } = useTranslation()
  const queryClient = useQueryClient()
  return {
    signIn: (returnTo = '/') => auth.signinRedirect({ ui_locales: i18n.language, state: { returnTo } }),
    signUp: (returnTo = '/') =>
      auth.signinRedirect({ prompt: 'create', ui_locales: i18n.language, state: { returnTo } }),
    reauthenticate: (returnTo = '/') =>
      auth.signinRedirect({ prompt: 'login', ui_locales: i18n.language, state: { returnTo } }),
    signOut: async () => {
      queryClient.clear()
      await auth.signoutRedirect({ post_logout_redirect_uri: `${window.location.origin}/` })
    },
  }
}
