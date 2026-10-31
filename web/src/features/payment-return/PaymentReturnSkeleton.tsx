import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Hero, Narrow } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PageStack } from 'src/components/PageStack'

// The result's shape while the first answer loads: the badge, the title and the rows of what it was for.
export const PaymentReturnSkeleton = () => {
  const { t } = useTranslation()
  return (
    <PageStack role="status" aria-busy="true" aria-label={t('paymentReturn.waiting.title')}>
      <Hero>
        <Skeleton variant="circular" width={mockupTokens.space.stateBadge} height={mockupTokens.space.stateBadge} />
        <Skeleton variant="text" width="50%" />
      </Hero>
      <Narrow>
        <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight * 3} />
      </Narrow>
    </PageStack>
  )
}
