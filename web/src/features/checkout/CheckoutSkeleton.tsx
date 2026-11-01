import { useTranslation } from 'react-i18next'
import { Card, Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens, tokens } from 'src/app/tokens'
import { BookingRow, Grow, MainColumn, Page, SideCard, Summary } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'

const { checkoutBones: bones } = mockupTokens

// On a phone the countdown stands first, above the booking.
const CountdownBone = styled(Skeleton)(({ theme }) => ({
  order: -1,
  flexShrink: 0,
  [theme.breakpoints.up('md')]: { order: 0 },
}))

const SummaryBone = styled(Summary)(({ theme }) => ({
  minHeight: bones.summary,
  [theme.breakpoints.down('md')]: { minHeight: bones.summaryPhone },
}))

const NoteBone = styled(Card)({ minHeight: bones.note })

const Block = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(5),
}))

// Checkout's shape while the price check and the hold load: the countdown, the booking, the payment blocks, the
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
        <Block>
          <Typography variant="subtitle1" component="p">
            <Skeleton variant="text" width="30%" />
          </Typography>
          <Skeleton variant="rounded" height={bones.methods} />
        </Block>
        <Block>
          <Typography variant="subtitle1" component="p">
            <Skeleton variant="text" width="30%" />
          </Typography>
          <Skeleton variant="rounded" height={bones.tenders} />
        </Block>
        <NoteBone>
          <Skeleton variant="text" width="60%" />
        </NoteBone>
      </MainColumn>
      <SideCard>
        <CountdownBone variant="rounded" height={tokens.space.minTarget} />
        <SummaryBone>
          <Skeleton variant="text" width="80%" />
          <Skeleton variant="text" width="40%" />
        </SummaryBone>
        <Skeleton variant="rounded" height={tokens.space.buttonHeight} />
      </SideCard>
    </Page>
  )
}
