import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { AlertIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { useAuthActions } from './useAuthActions'

// The sign-in did not complete (a rejected or expired callback, or the sign-in page could not be reached).
export const SignInFailedView = ({ returnTo }: { returnTo: string }) => {
  const { t } = useTranslation()
  const { signIn } = useAuthActions()
  const [failed, setFailed] = useState(false)
  return (
    <StateView
      tone="warning"
      icon={<AlertIcon />}
      title={t('auth.signInFailed.title')}
      message={t(failed ? 'common.error.retryLater' : 'auth.signInFailed.body')}
      action={
        <Button
          onClick={() => {
            signIn(returnTo).catch(() => {
              setFailed(true)
            })
          }}
        >
          {t('auth.signInFailed.action')}
        </Button>
      }
    />
  )
}
