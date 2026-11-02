import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { AdminNoteLine } from 'src/components/AdminNote'
import { AlertIcon } from 'src/components/icons/icons'

// G-M2: staff of a centre that has not opened yet work in the normal app, under this one line.
export const PreliveBanner = () => {
  const { t } = useTranslation()
  const { prelive } = useCentre()
  if (!prelive) return null
  return (
    <AdminNoteLine tone="accent" role="status">
      <AlertIcon />
      <Typography variant="inherit" component="p">
        {t('nav.preliveBanner')}
      </Typography>
    </AdminNoteLine>
  )
}
