import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { AlertIcon } from './icons/icons'
import { StateView } from './StateView'

// Error view with a reload action; full page from the error boundaries (never a white screen), inline in a shell.
export const ErrorView = ({ title, inline = false }: { title?: string; inline?: boolean }) => {
  const { t } = useTranslation()
  return (
    <StateView
      inline={inline}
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
