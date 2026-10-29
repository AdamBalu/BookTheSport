import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

// The staff list and invitations land with the staff-screen task; the route and its guards are live already.
export const StaffView = () => {
  const { t } = useTranslation()
  return <Typography variant="h1">{t('staff.title')}</Typography>
}
