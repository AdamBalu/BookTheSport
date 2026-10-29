import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { FullPageCenter } from './FullPageCenter'

// Full-page error view with a reload action; rendered by the error boundaries, never a white screen.
export const ErrorView = ({ message }: { message?: string }) => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <Typography component="h1" variant="h5">
        {message ?? t('common.error.unexpected')}
      </Typography>
      <Button
        variant="contained"
        onClick={() => {
          window.location.reload()
        }}
      >
        {t('common.action.reload')}
      </Button>
    </FullPageCenter>
  )
}
