import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'

import { Button } from 'src/components/Button'
import { ShieldIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { returnPath } from './returnTo'
import { useAuthActions } from './useAuthActions'

export const TwoFactorRequiredView = () => {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const { reauthenticate } = useAuthActions()
  const [failed, setFailed] = useState(false)
  return (
    <StateView
      tone="warning"
      icon={<ShieldIcon />}
      title={t('auth.twoFactor.title')}
      message={t(failed ? 'common.error.retryLater' : 'auth.twoFactor.body')}
      action={
        <Button
          onClick={() => {
            reauthenticate(returnPath(pathname, search)).catch(() => {
              setFailed(true)
            })
          }}
        >
          {t('auth.twoFactor.action')}
        </Button>
      }
    />
  )
}
