import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FullPageCenter } from 'src/components/FullPageCenter'

export const CentreNotFoundView = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <Typography variant="h1">{t('centre.notFound.title')}</Typography>
      <Typography>{t('centre.notFound.body')}</Typography>
    </FullPageCenter>
  )
}
