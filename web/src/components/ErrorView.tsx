import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { AlertIcon } from './icons/icons'
import { StateView } from './StateView'

// Full-page error view with a reload action; rendered by the error boundaries, never a white screen.
export const ErrorView = ({ title }: { title?: string }) => {
  const { t } = useTranslation()
  return (
    <StateView
      tone="warning"
      icon={<AlertIcon />}
      title={title ?? t('common.error.unexpected')}
      message={t('common.error.retryLater')}
      action={
        <Button
          onClick={() => {
            window.location.reload()
          }}
        >
          {t('common.action.reload')}
        </Button>
      }
    />
  )
}
