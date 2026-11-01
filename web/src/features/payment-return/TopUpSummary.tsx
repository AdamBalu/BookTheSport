import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'

import { useMoney } from 'src/centre/useMoney'
import { WalletIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { DetailText } from 'src/components/order-confirmation/OrderConfirmation.styles'

import { ReturnAmount } from './ReturnAmount'

import type { MyPaymentDto } from 'src/api/model'

const MutedIconRow = styled(ListRow)(({ theme }) => ({ '& > svg': { color: theme.vars.palette.text.secondary } }))

// What the payment was for (G-KC2): one row, "Dobití kreditu" and its amount.
export const TopUpSummary = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <ListSurface>
      <MutedIconRow>
        <WalletIcon />
        <DetailText>{t('paymentReturn.topUp.item')}</DetailText>
        <ReturnAmount>{money(payment.amountMinor)}</ReturnAmount>
      </MutedIconRow>
    </ListSurface>
  )
}
