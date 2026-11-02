import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { Typography } from '@mui/material'

import { BOOK_ROUTE, MY_PAYMENTS_ROUTE, PASSES_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { ErrorView } from 'src/components/ErrorView'
import { ClockIcon, HistoryIcon } from 'src/components/icons/icons'
import { NotFoundView } from 'src/components/NotFoundView'
import { CardPaperButton } from 'src/components/PaperButton'
import { isWholeSurplus } from 'src/components/payment/isWholeSurplus'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'
import { apiErrorStatus } from 'src/utils/apiError'
import { leavePage } from 'src/utils/leavePage'

import { OpenOutcome } from './OpenOutcome'
import { PaidOutcome } from './PaidOutcome'
import { PaymentReturnSkeleton } from './PaymentReturnSkeleton'
import { ProductOutcome } from './ProductOutcome'
import { ProductSummary } from './ProductSummary'
import { ReturnLayout } from './ReturnLayout'
import { ReturnOrderSummary } from './ReturnOrderSummary'
import { TopUpOutcome } from './TopUpOutcome'
import { TopUpSummary } from './TopUpSummary'
import { usePaymentReturn } from './usePaymentReturn'

const NOT_FOUND = 404

// screen-payment-return (G-P2): where the gateway sends the customer back. It never says paid from the URL: every state
// is the server's answer, signed in and for the customer's own payment only (404).
export const PaymentReturnView = () => {
  const { t } = useTranslation()
  const money = useMoney()
  const { vouchersOnly } = usePassesTab()
  const { reservations } = useCentreModules()
  const { paymentId = '' } = useParams()
  const { payment, waitedOut } = usePaymentReturn(paymentId)
  if (!payment.data) {
    if (apiErrorStatus(payment.error) === NOT_FOUND) return <NotFoundView />
    return waitedOut ? <ErrorView /> : <PaymentReturnSkeleton />
  }
  const { outcome, redirectUrl, topUp } = payment.data
  const surplus = isWholeSurplus(payment.data)
  const settled = outcome === 'paid' || outcome === 'cancelled' || outcome === 'failed'
  const product = payment.data.productName !== null
  if (topUp && settled) return <TopUpOutcome payment={payment.data} />
  if (product && settled) return <ProductOutcome payment={payment.data} />
  if (outcome === 'paid') return <PaidOutcome payment={payment.data} />
  if (outcome === 'cancelled' || outcome === 'failed') return <OpenOutcome payment={payment.data} outcome={outcome} />
  if (outcome === 'returned')
    return (
      <ReturnLayout
        tone="warning"
        icon={<HistoryIcon />}
        title={t('paymentReturn.returned.title')}
        message={t(
          surplus
            ? 'paymentReturn.returned.surplusBody'
            : product
              ? 'paymentReturn.returned.productBody'
              : 'paymentReturn.returned.body',
        )}
        actions={
          <>
            {product && (
              <Button component={Link} to={PASSES_ROUTE}>
                {t(vouchersOnly ? 'paymentReturn.product.vouchersOnly.back' : 'paymentReturn.product.back')}
              </Button>
            )}
            {!product && reservations && (
              <Button component={Link} to={BOOK_ROUTE}>
                {t('paymentReturn.bookAgain')}
              </Button>
            )}
            <Button variant="text" component={Link} to={MY_PAYMENTS_ROUTE}>
              {t('paymentReturn.myPayments')}
            </Button>
          </>
        }
      >
        {product ? <ProductSummary payment={payment.data} /> : <ReturnOrderSummary payment={payment.data} stacked />}
        {surplus &&
          payment.data.refunds.map(({ amountMinor, target }, index) => (
            <Typography key={index} variant="body2" component="p" align="center" className="tnum">
              {t(`account.payments.refund.${target}`, { amount: money(amountMinor) })}
            </Typography>
          ))}
      </ReturnLayout>
    )
  return (
    <ReturnLayout
      tone="accent"
      icon={<ClockIcon />}
      waiting={!waitedOut}
      title={t('paymentReturn.waiting.title')}
      message={t(waitedOut ? 'paymentReturn.waiting.long' : 'paymentReturn.waiting.body')}
      actions={
        <>
          {redirectUrl !== null && (
            <Button
              onClick={() => {
                leavePage(redirectUrl)
              }}
            >
              {t('checkout.resume')}
            </Button>
          )}
          {waitedOut && (
            <CardPaperButton component={Link} to={MY_PAYMENTS_ROUTE}>
              {t('paymentReturn.myPayments')}
            </CardPaperButton>
          )}
        </>
      }
    >
      {topUp && <TopUpSummary payment={payment.data} />}
      {product && <ProductSummary payment={payment.data} />}
      {!topUp && !product && <ReturnOrderSummary payment={payment.data} />}
    </ReturnLayout>
  )
}
