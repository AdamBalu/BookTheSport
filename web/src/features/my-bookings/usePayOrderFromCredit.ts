import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { useMeCreditSpendSpendOnOrder, useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import {
  getMyBookingsGetQueryKey,
  getMyOrdersGetQueryKey,
  useMyOrdersGet,
} from 'src/api/endpoints/my-bookings/my-bookings'
import { useMoney } from 'src/centre/useMoney'
import { useWalletRefresh } from 'src/components/credit/useWalletRefresh'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import type { MyBookingDto } from 'src/api/model'

// "Zaplatit z kreditu" on an unpaid booking (§2.4): `min(available, outstanding)` of its order, an explicit tap with the
// figure the customer saw. The server may count the order otherwise (a court's fee), and then says its own figure, which
// the button takes over: the next tap goes with it.
export const usePayOrderFromCredit = ({ id, orderId }: Pick<MyBookingDto, 'id' | 'orderId'>, wanted: boolean) => {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { refreshMoney } = useWalletRefresh()
  const wallet = useWalletGetWallet({ query: { enabled: wanted, retry: false } })
  const order = useMyOrdersGet(orderId, { query: { enabled: wanted } })
  const [told, setTold] = useState<number | null>(null)
  const refresh = () => {
    refreshMoney()
    for (const queryKey of [getMyBookingsGetQueryKey(id), getMyOrdersGetQueryKey(orderId)])
      void queryClient.invalidateQueries({ queryKey })
  }
  const spend = useMeCreditSpendSpendOnOrder({
    mutation: {
      onSuccess: ({ amountMinor }) => {
        setTold(null)
        refresh()
        enqueueSnackbar(t('wallet.debt.paid', { amount: money(amountMinor) }), { variant: 'success' })
      },
      onError: (error) => {
        if (apiErrorCode(error) === 'CREDIT_CHANGED') setTold(Number(apiErrorDetails(error)[0]))
        refresh()
        enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
      },
    },
  })
  const counted =
    wallet.data && order.data ? Math.min(wallet.data.availableMinor, order.data.payment.outstandingMinor) : 0
  const drawMinor = wanted ? (told ?? counted) : 0
  return {
    drawMinor,
    spending: spend.isPending,
    payFromCredit: () => {
      spend.mutate({ orderId, data: { expectedMinor: drawMinor } })
    },
  }
}
