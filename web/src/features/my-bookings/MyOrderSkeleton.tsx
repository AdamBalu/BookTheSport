import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageStack } from 'src/components/PageStack'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { QrCodeCard } from 'src/components/QrCodeCard'

import {
  Actions,
  Columns,
  CourtBlock,
  CourtHeading,
  DetailsColumn,
  SideCard,
  TitleRow,
  TitleText,
} from './BookingDetailView.styles'

const COURTS = 2
const SUMMARY_ROWS = 2
const { space, checkout } = mockupTokens

// The order's shape while it loads: the title, the total and payment beside the actions, then two courts.
export const MyOrderSkeleton = () => {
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
          <Skeleton variant="rounded" height={space.listItemHeight * SUMMARY_ROWS} />
        </DetailsColumn>
        <SideCard>
          <Actions>
            <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
          </Actions>
        </SideCard>
      </Columns>
      {Array.from({ length: COURTS }, (_, index) => (
        <CourtBlock key={index}>
          <CourtHeading>
            <Skeleton variant="text" width={checkout.qr} />
          </CourtHeading>
          <Columns>
            <DetailsColumn>
              <Skeleton variant="rounded" height={space.listItemHeight * SUMMARY_ROWS} />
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
        </CourtBlock>
      ))}
    </PageStack>
  )
}
