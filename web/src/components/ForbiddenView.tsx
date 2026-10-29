import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

export const ForbiddenView = () => {
  const { t } = useTranslation()
  return <Typography variant="h2">{t('common.error.forbidden')}</Typography>
}
