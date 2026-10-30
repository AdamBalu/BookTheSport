import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageStack } from 'src/components/PageStack'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { QrCodeCard } from 'src/components/QrCodeCard'

import { Actions, Columns, DetailsColumn, SideCard, TitleRow, TitleText } from './BookingDetailView.styles'

const ROWS = 3
const { space, checkout } = mockupTokens

// The detail's shape while the booking loads: the title, the code card, the details list and the actions.
export const BookingDetailSkeleton = () => {
  const { t } = useTranslation()
  return (
    <PageStack role="status" aria-busy="true" aria-label={t('myBookings.detail.title')}>
      <PhoneAppBar>
        <Skeleton variant="text" width="40%" />
      </PhoneAppBar>
      <TitleRow>
        <TitleText>
          <Skeleton variant="text" width={checkout.qr} />
          <Skeleton variant="text" width={checkout.qr} />
        </TitleText>
      </TitleRow>
      <Columns>
        <DetailsColumn>
          <Skeleton variant="rounded" height={space.listItemHeight * ROWS} />
        </DetailsColumn>
        <SideCard>
          <QrCodeCard>
            <Skeleton variant="rounded" width={checkout.qr} height={checkout.qr} />
          </QrCodeCard>
          <Actions>
            <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
          </Actions>
        </SideCard>
      </Columns>
    </PageStack>
  )
}
