import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useMeCreditSpendSpendOnDebts } from 'src/api/endpoints/credit/credit'
import { useMoney } from 'src/centre/useMoney'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { useWalletRefresh } from './useWalletRefresh'

const NOTHING_DUE = 'payOnline.nothingDue'

// "Zaplatit z kreditu" (§2.6): an explicit tap, with the figure the customer saw. A different figure on the server is
// 409 CREDIT_CHANGED with nothing moved, and the wallet reads again so the button shows the new one.
export const usePayDebtsFromCredit = () => {
  const { t } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const { refreshMoney } = useWalletRefresh()
  const spend = useMeCreditSpendSpendOnDebts({
    mutation: {
      onSuccess: (payments) => {
        refreshMoney()
        const amount = money(payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0))
        enqueueSnackbar(t('wallet.debt.paid', { amount }), { variant: 'success' })
      },
      onError: (error) => {
        refreshMoney()
        const key =
          apiErrorCode(error) === 'NOTHING_DUE' ? NOTHING_DUE : errorMessageKey(error, 'common.error.retryLater')
        enqueueSnackbar(t(key), { variant: 'error' })
      },
    },
  })
  return {
    spending: spend.isPending,
    payFromCredit: (expectedMinor: number) => {
      spend.mutate({ data: { expectedMinor } })
    },
  }
}
