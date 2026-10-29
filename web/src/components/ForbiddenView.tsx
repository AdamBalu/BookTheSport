import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

export const ForbiddenView = () => {
  const { t } = useTranslation()
  return (
    <Typography component="h2" variant="h5">
      {t('common.error.forbidden')}
    </Typography>
  )
}
