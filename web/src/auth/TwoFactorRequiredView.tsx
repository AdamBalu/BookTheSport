import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { Button } from '@mui/material'

import { ShieldIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { useAuthActions } from './useAuthActions'

export const TwoFactorRequiredView = () => {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const { reauthenticate } = useAuthActions()
  return (
    <StateView
      tone="warning"
      icon={<ShieldIcon />}
      title={t('auth.twoFactor.title')}
      message={t('auth.twoFactor.body')}
      action={
        <Button
          onClick={() => {
            void reauthenticate(`${pathname}${search}`)
          }}
        >
          {t('auth.twoFactor.action')}
        </Button>
      }
    />
  )
}
