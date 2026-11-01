import { useTranslation } from 'react-i18next'
import { Card, Skeleton, Typography } from '@mui/material'

import { tokens } from 'src/app/tokens'
import { BookingRow, Grow, MainColumn, Page, SideCard, Summary } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'

// Checkout's shape while the price check and the hold load: the countdown, the booking, the payment card, the
// summary and the button.
export const CheckoutSkeleton = ({ pickerTo }: { pickerTo: string }) => {
  const { t } = useTranslation()
  return (
    <Page role="status" aria-busy="true" aria-label={t('checkout.title')}>
      <CheckoutTitle to={pickerTo} />
      <MainColumn>
        <BookingRow>
          <Grow>
            <Typography variant="subtitle1" component="p">
              <Skeleton variant="text" width="50%" />
            </Typography>
            <Typography variant="subtitle1" component="p">
              <Skeleton variant="text" width="70%" />
            </Typography>
          </Grow>
          <Skeleton variant="text" width="15%" />
        </BookingRow>
        <Card>
          <Skeleton variant="text" width="60%" />
        </Card>
      </MainColumn>
      <SideCard>
        <Skeleton variant="rounded" height={tokens.space.minTarget} />
        <Summary>
          <Skeleton variant="text" width="80%" />
          <Skeleton variant="text" width="40%" />
        </Summary>
        <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
      </SideCard>
    </Page>
  )
}
