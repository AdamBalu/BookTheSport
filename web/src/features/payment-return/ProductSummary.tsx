import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'

import { useMoney } from 'src/centre/useMoney'
import { BenefitCardIcon, CalendarIcon, WalletIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { DetailText } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PRODUCT_KIND_ICON } from 'src/components/payment/productKindIcon'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatLocalDate } from 'src/utils/localTime'

import { ReturnAmount } from './ReturnAmount'

import type { MyPaymentDto } from 'src/api/model'

const MutedIconRow = styled(ListRow)(({ theme }) => ({ '& > svg': { color: theme.vars.palette.text.secondary } }))

const ProductName = ({ payment }: { payment: MyPaymentDto }) => {
  const Icon = PRODUCT_KIND_ICON[payment.productKind ?? 'pass']
  return (
    <>
      <Icon />
      <DetailText>{payment.productName}</DetailText>
    </>
  )
}

// What is still undecided or did not happen (G-V7): the product and the amount.
export const ProductSummary = ({ payment }: { payment: MyPaymentDto }) => {
  const money = useMoney()
  return (
    <ListSurface>
      <MutedIconRow>
        <ProductName payment={payment} />
        <ReturnAmount>{money(payment.amountMinor)}</ReturnAmount>
      </MutedIconRow>
    </ListSurface>
  )
}

// What was bought (G-V7): the product, a membership's dates, and the money: "Z kreditu" and the gateway's line beside it,
// each from the server.
export const ProductPaidSummary = ({ payment }: { payment: MyPaymentDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { membership, creditDrawMinor, tender, amountMinor } = payment
  const byCredit = tender === 'credit'
  return (
    <ListSurface>
      <MutedIconRow>
        <ProductName payment={payment} />
      </MutedIconRow>
      {membership && (
        <MutedIconRow>
          <CalendarIcon />
          <DetailText className="tnum">
            {formatLocalDate(membership.startsOn, i18n.language, true)} –{' '}
            {formatLocalDate(membership.endsOn, i18n.language, true)}
          </DetailText>
        </MutedIconRow>
      )}
      {creditDrawMinor > 0 && (
        <MutedIconRow>
          <WalletIcon />
          <DetailText>{t('paymentReturn.product.fromCredit')}</DetailText>
          <ReturnAmount>{money(creditDrawMinor)}</ReturnAmount>
        </MutedIconRow>
      )}
      <MutedIconRow>
        {byCredit ? <WalletIcon /> : <BenefitCardIcon />}
        <DetailText>{t(byCredit ? 'paymentReturn.product.fromCredit' : 'paymentReturn.online')}</DetailText>
        <StatusBadge tone="accent">{t('paymentReturn.product.paid', { amount: money(amountMinor) })}</StatusBadge>
      </MutedIconRow>
    </ListSurface>
  )
}
