import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useMyPaymentsCancel, useMyPaymentsGet } from 'src/api/endpoints/payments/payments'
import { PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { useWalletRefresh } from 'src/components/credit/useWalletRefresh'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { CardPaperButton } from 'src/components/PaperButton'
import { errorMessageKey } from 'src/utils/apiError'
import { leavePage } from 'src/utils/leavePage'

import { DebtActions, Group } from './WalletView.styles'

type TopUpResumeProps = { paymentId: string; onEnded: () => void }

// G-P1: a live payment found on the way to the gateway: the amounts are gone until it ends. A cancel the gateway
// answered with anything but "cancelled" may have become money, so the return page reads what it became.
export const TopUpResume = ({ paymentId, onEnded }: TopUpResumeProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const navigate = useNavigate()
  const { enqueueSnackbar } = useSnackbar()
  const { refreshMoney } = useWalletRefresh()
  const payment = useMyPaymentsGet(paymentId)
  const cancel = useMyPaymentsCancel({
    mutation: {
      onSuccess: async ({ outcome }) => {
        refreshMoney()
        if (outcome === 'paid' || outcome === 'returned') {
          await navigate(generatePath(PAYMENT_RETURN_ROUTE, { paymentId }))
          return
        }
        onEnded()
      },
      onError: (error) => {
        enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
      },
    },
  })
  const redirectUrl = payment.data?.redirectUrl ?? null
  return (
    <Group>
      <Notice tone="accent" role="status">
        <InfoIcon />
        <Group tight>
          <b>{t('checkout.resumeTitle')}</b>
          {payment.data && (
            <Typography variant="caption" component="span">
              {t('checkout.resumeBody', { price: money(payment.data.amountMinor) })}
            </Typography>
          )}
        </Group>
      </Notice>
      <DebtActions>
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
            cancel.mutate({ paymentId })
          }}
        >
          {t('checkout.cancelPayment')}
        </CardPaperButton>
      </DebtActions>
    </Group>
  )
}
