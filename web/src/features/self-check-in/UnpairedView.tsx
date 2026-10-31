import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { CHECK_IN_ROUTE } from 'src/app/routes'
import { LockIcon, UserIcon } from 'src/components/icons/icons'

import { KioskMessage } from './KioskMessage'
import { KioskButton } from './SelfCheckInView.styles'

// G-K16: no token, or a 401 cleared it. The staff sign-in leads to Check-in, where reception pairs the tablet again.
export const UnpairedView = () => {
  const { t } = useTranslation()
  return (
    <KioskMessage icon={<LockIcon />} title={t('selfCheckIn.unpaired.title')}>
      <Typography component="p">{t('selfCheckIn.unpaired.body')}</Typography>
      <KioskButton component={Link} to={CHECK_IN_ROUTE} startIcon={<UserIcon />}>
        {t('selfCheckIn.unpaired.staff')}
      </KioskButton>
    </KioskMessage>
  )
}
