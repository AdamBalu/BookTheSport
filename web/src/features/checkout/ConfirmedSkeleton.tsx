import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageStack } from 'src/components/PageStack'
import { QrCodeCard } from 'src/components/QrCodeCard'

import { MainColumn } from './CheckoutView.styles'
import { Body, Codes, Hero } from './ConfirmedView.styles'

// The confirmed page's shape while the order loads (a reload): the badge and title, the code card, the details.
export const ConfirmedSkeleton = () => {
  const { t } = useTranslation()
  return (
    <PageStack role="status" aria-busy="true" aria-label={t('checkout.confirmed.title')}>
      <Hero>
        <Skeleton variant="circular" width={mockupTokens.space.stateBadge} height={mockupTokens.space.stateBadge} />
        <Skeleton variant="text" width="40%" />
      </Hero>
      <Body several={false}>
        <Codes>
          <QrCodeCard>
            <Skeleton variant="rounded" width={mockupTokens.checkout.qr} height={mockupTokens.checkout.qr} />
          </QrCodeCard>
        </Codes>
        <MainColumn>
          <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight * 3} />
          <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
        </MainColumn>
      </Body>
    </PageStack>
  )
}
