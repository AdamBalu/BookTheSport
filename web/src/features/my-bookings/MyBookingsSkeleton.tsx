import { useTranslation } from 'react-i18next'
import { Card, Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { Cards, CardText } from './MyBookingsView.styles'

const CARDS = 3

// G19 loading: three cards shaped like the booking cards (day, window, court, badge).
export const MyBookingsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <Cards role="status" aria-busy="true" aria-label={t('myBookings.loading')}>
      {Array.from({ length: CARDS }, (_, index) => (
        <Card key={index} aria-hidden>
          <CardText>
            <Typography variant="caption" component="p">
              <Skeleton variant="text" width="30%" />
            </Typography>
            <Typography variant="h2" component="p">
              <Skeleton variant="text" width="45%" />
            </Typography>
            <Typography variant="caption" component="p">
              <Skeleton variant="text" width="40%" />
            </Typography>
            <Skeleton variant="rounded" width="28%" height={mockupTokens.space.badgeHeight} />
          </CardText>
        </Card>
      ))}
    </Cards>
  )
}
