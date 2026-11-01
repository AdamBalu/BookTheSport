import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PaymentItem, PaymentText } from 'src/components/payment/PaymentRow.styles'

const ROWS = 4

// G-P6 loading: rows shaped like the payments.
export const MyPaymentsSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ListSurface role="status" aria-busy="true" aria-label={t('account.payments.loading')}>
      {Array.from({ length: ROWS }, (_, index) => (
        <PaymentItem key={index} aria-hidden>
          <PaymentText>
            <Skeleton variant="text" width="45%" />
            <Skeleton variant="text" width="70%" />
          </PaymentText>
          <Skeleton variant="text" width={mockupTokens.space.listItemHeight} />
        </PaymentItem>
      ))}
    </ListSurface>
  )
}
