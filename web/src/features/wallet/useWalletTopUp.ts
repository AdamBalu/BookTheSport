import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useWalletTopUp as useTopUpMutation } from 'src/api/endpoints/credit/credit'
import { useWalletRefresh } from 'src/components/credit/useWalletRefresh'
import { useLeaveForGateway } from 'src/components/payment/useLeaveForGateway'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { deviceWallet } from 'src/utils/deviceWallet'

import type { ErrorCode } from 'src/api/model'

const REFUSAL_COPY: Partial<Record<ErrorCode, string>> = {
  BOOKING_BLOCKED: 'payOnline.blocked',
  PAYMENT_METHOD_UNAVAILABLE: 'payOnline.unavailable',
  COMPANY_INCOMPLETE: 'payOnline.unavailable',
}

// The dock's button (§2.3, D-K5): the channel of this device, or the gateway's own choice, and away to its page. A live
// payment found instead takes the choices away until it ends (G-P1); any other refusal may mean the settings changed.
export const useWalletTopUp = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { refreshWallet } = useWalletRefresh()
  const { leaving, leave } = useLeaveForGateway()
  const [wallet] = useState(deviceWallet)
  const [livePaymentId, setLivePaymentId] = useState<string | null>(null)
  const topUp = useTopUpMutation({
    mutation: {
      onSuccess: ({ redirectUrl }) => {
        leave(redirectUrl)
      },
      onError: (error) => {
        const code = apiErrorCode(error)
        const [live] = apiErrorDetails(error)
        if (code === 'PAYMENT_IN_PROGRESS' && live !== undefined) {
          setLivePaymentId(live)
          return
        }
        refreshWallet()
        const copy = code === null ? undefined : REFUSAL_COPY[code]
        enqueueSnackbar(t(copy ?? errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
      },
    },
  })
  return {
    wallet,
    livePaymentId,
    clearLivePayment: () => {
      setLivePaymentId(null)
    },
    starting: topUp.isPending || leaving,
    start: (amountMinor: number) => {
      topUp.mutate({ data: { amountMinor, channel: wallet ?? 'all' } })
    },
  }
}
