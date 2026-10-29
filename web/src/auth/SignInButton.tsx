import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Button } from '@mui/material'

import { useAuthActions } from './useAuthActions'

// The guest's "Přihlásit se" (screen-public-home app bar); sign-in returns to the start page, which picks the shell.
export const SignInButton = ({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const { signIn } = useAuthActions()
  const { enqueueSnackbar } = useSnackbar()
  return (
    <Button
      className={className}
      variant="text"
      size="small"
      onClick={() => {
        signIn().catch(() => {
          enqueueSnackbar(t('auth.signInUnavailable'), { variant: 'error' })
        })
      }}
    >
      {t('auth.signIn')}
    </Button>
  )
}
