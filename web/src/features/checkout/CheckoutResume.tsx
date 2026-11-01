import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { useMyPaymentsCancel, useMyPaymentsGet } from 'src/api/endpoints/payments/payments'
import { PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { HoldCountdown } from 'src/components/hold/HoldCountdown'
import { useHoldClock } from 'src/components/hold/useHoldClock'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { CardPaperButton } from 'src/components/PaperButton'
import { Actions, MainColumn, Page, ResumeNote, SideCard } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { errorMessageKey } from 'src/utils/apiError'
import { leavePage } from 'src/utils/leavePage'

import { BookingSummaryCard } from './BookingSummaryCard'
import { type Checkout, checkoutQuery } from './checkout.queries'
import { PriceSummary } from './PriceSummary'

import type { PendingPaymentDto } from 'src/api/model'

type CheckoutResumeProps = { checkout: Checkout; pending: PendingPaymentDto; pickerTo: string }

// G-P1: a live payment found on the page: the choices are gone until it ends, and the order shows the draft it is
// paying. The amount is the payment's own, which with cards is what they leave, and credit it reserved is said (G-KC3).
// A cancel the gateway answered with anything but "cancelled" may have become money, so the return page reads what it
// became.
export const CheckoutResume = ({ checkout, pending, pickerTo }: CheckoutResumeProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { order, deadline } = checkout
  const left = useHoldClock(deadline)
  const payment = useMyPaymentsGet(pending.paymentId)
  const cancel = useMyPaymentsCancel({
    mutation: {
      onSuccess: async ({ outcome }) => {
        if (outcome === 'paid' || outcome === 'returned') {
          await navigate(generatePath(PAYMENT_RETURN_ROUTE, { paymentId: pending.paymentId }))
          return
        }
        await queryClient.invalidateQueries({ queryKey: checkoutQuery(order.orderId).queryKey })
      },
      onError: (error) => {
        enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
      },
    },
  })
  const { redirectUrl, creditDrawMinor: drawMinor } = pending
  return (
    <Page>
      <CheckoutTitle to={pickerTo} />
      <MainColumn>
        <BookingSummaryCard order={order} lines={order.price.lines} />
        <Notice tone="accent" role="status">
          <InfoIcon />
          <ResumeNote>
            <b>{t('checkout.resumeTitle')}</b>
            {payment.data && (
              <Typography variant="caption" component="span">
                {t('checkout.resumeBody', { price: money(payment.data.amountMinor) })}
                {drawMinor > 0 && ` ${t('checkout.credit.resume', { price: money(drawMinor) })}`}
              </Typography>
            )}
          </ResumeNote>
        </Notice>
      </MainColumn>
      <SideCard>
        <HoldCountdown left={left} courts={order.bookings.length} />
        <PriceSummary
          order={order}
          price={order.price}
          benefit={null}
          credit={drawMinor > 0 && payment.data ? { drawMinor, restMinor: payment.data.amountMinor } : null}
        />
        <Actions>
          <Button
            fullWidth
            disabled={redirectUrl === null || cancel.isPending}
            onClick={() => {
              if (redirectUrl) leavePage(redirectUrl)
            }}
          >
            {t('checkout.resume')}
          </Button>
          <CardPaperButton
            fullWidth
            loading={cancel.isPending}
            onClick={() => {
              cancel.mutate({ paymentId: pending.paymentId })
            }}
          >
            {t('checkout.cancelPayment')}
          </CardPaperButton>
        </Actions>
      </SideCard>
    </Page>
  )
}
