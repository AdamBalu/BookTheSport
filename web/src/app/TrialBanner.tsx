import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useTrialDaysLeft } from 'src/centre/useTrialDaysLeft'
import { AdminNoteLine } from 'src/components/AdminNote'
import { ClockIcon } from 'src/components/icons/icons'

// PLT-5: the staff of a trial centre work in the normal app, under this one line.
export const TrialBanner = () => {
  const { t } = useTranslation()
  const daysLeft = useTrialDaysLeft()
  if (daysLeft === null) return null
  return (
    <AdminNoteLine tone="accent" role="status">
      <ClockIcon />
      <Typography variant="inherit" component="p">
        {t('nav.trialDaysLeft', { count: daysLeft })}
      </Typography>
    </AdminNoteLine>
  )
}
