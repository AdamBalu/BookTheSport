import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useAuthActions } from './useAuthActions'

// The guest's sign-in; it returns to the start page, which picks the shell.
export const useSignIn = () => {
  const { t } = useTranslation()
  const { signIn } = useAuthActions()
  const { enqueueSnackbar } = useSnackbar()
  return () => {
    signIn().catch(() => {
      enqueueSnackbar(t('auth.signInUnavailable'), { variant: 'error' })
    })
  }
}
