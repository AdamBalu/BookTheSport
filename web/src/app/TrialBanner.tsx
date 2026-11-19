import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { HOME_ROUTE } from 'src/app/routes'
import { useTrialDaysLeft } from 'src/centre/useTrialDaysLeft'
import { AdminNoteLine } from 'src/components/AdminNote'
import { Button } from 'src/components/Button'
import { ClockIcon } from 'src/components/icons/icons'

// PLT-5: the staff of a trial centre work in the normal app, under this one line, with a way to the customer side.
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
      {/* The trial admin is also a customer here: one step to the booking side the visitor came to see. */}
      <Button component={Link} to={HOME_ROUTE} variant="text" sx={{ marginLeft: 'auto', flexShrink: 0 }}>
        {t('nav.trialViewAsCustomer')}
      </Button>
    </AdminNoteLine>
  )
}
