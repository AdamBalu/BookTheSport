import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SideCard } from './SelectionSummary.styles'

// The desktop's "Vaše rezervace" before a time is chosen (screen-booking-full-day, G4).
export const EmptySummary = ({ nearest }: { nearest: boolean }) => {
  const { t } = useTranslation()
  return (
    <SideCard component="section" aria-label={t('booking.summary.title')}>
      <Typography variant="caption">{t('booking.summary.title')}</Typography>
      <Typography variant="subtitle1" component="p">
        {t('booking.summary.empty')}
      </Typography>
      <Typography variant="caption">
        {t(nearest ? 'booking.summary.emptyNearest' : 'booking.summary.emptyPick')}
      </Typography>
    </SideCard>
  )
}
