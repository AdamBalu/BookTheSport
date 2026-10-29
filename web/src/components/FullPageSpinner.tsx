import { useTranslation } from 'react-i18next'
import { CircularProgress } from '@mui/material'

import { FullPageCenter } from './FullPageCenter'

export const FullPageSpinner = () => {
  const { t } = useTranslation()
  return (
    <FullPageCenter>
      <CircularProgress aria-label={t('common.loading')} />
    </FullPageCenter>
  )
}
