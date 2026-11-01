import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getWalletGetWalletQueryKey } from 'src/api/endpoints/credit/credit'
import { getMyHoldingsGetMineQueryKey } from 'src/api/endpoints/holdings/holdings'
import {
  getMyPaymentsGetAllQueryKey,
  getMyProductOrdersGetShopQueryKey,
  useMyProductOrdersStart,
} from 'src/api/endpoints/payments/payments'
import { PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { useLeaveForGateway } from 'src/components/payment/useLeaveForGateway'
import { apiErrorCode, apiErrorDetails, apiErrorStatus, errorMessageKey } from 'src/utils/apiError'

import type { ErrorCode, PaymentChannel } from 'src/api/model'

const BAD_GATEWAY = 502
const NOT_FOUND = 404

export type ProductRefusal = 'blocked' | 'blockedLimit' | 'offSale' | 'overlap' | 'gatewayDown'

const REFUSALS: Partial<Record<ErrorCode, ProductRefusal>> = {
  BOOKING_BLOCKED: 'blocked',
  BOOKING_BLOCKED_LIMIT: 'blockedLimit',
  PRODUCT_NOT_ON_SALE: 'offSale',
  GROUP_MEMBERSHIP_OVERLAP: 'overlap',
  GATEWAY_UNAVAILABLE: 'gatewayDown',
}

const TOASTS: Partial<Record<ErrorCode, string>> = {
  PAYMENT_METHOD_UNAVAILABLE: 'payOnline.unavailable',
  COMPANY_INCOMPLETE: 'payOnline.unavailable',
}

type BuyOptions = {
  productId: string
  channel: PaymentChannel
  acceptTermsVersion: number | null
  creditMinor: number | null
  validFrom: string | null
}

// The button of a product's checkout (passes design §8.3): one id per purchase meant, minted when the page opens and kept
// across a double tap, a network retry and any refusal; a 502 ended that attempt, so the next tap is a new one. A page
// opened anew after a failed or cancelled payment has its own. The answer takes the customer to the gateway's page, or
// to the return page, which reads what became of it. A live payment found instead is shown there too.
export const useProductOrder = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { leaving, leave } = useLeaveForGateway()
  const [clientRequestId, setClientRequestId] = useState(() => crypto.randomUUID())
  const [refusal, setRefusal] = useState<ProductRefusal | null>(null)
  const [termsVersion, setTermsVersion] = useState<number | null>(null)
  const [owedMinor, setOwedMinor] = useState(0)
  const refresh = (keys: readonly (readonly unknown[])[]) =>
    Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  const start = useMyProductOrdersStart({
    mutation: {
      onSuccess: async ({ paymentId, redirectUrl }) => {
        if (redirectUrl !== null) {
          leave(redirectUrl)
          return
        }
        await refresh([
          getMyHoldingsGetMineQueryKey(),
          getWalletGetWalletQueryKey(),
          getMyProductOrdersGetShopQueryKey(),
          getMyPaymentsGetAllQueryKey(),
        ])
        await navigate(generatePath(PAYMENT_RETURN_ROUTE, { paymentId }))
      },
      onError: async (error) => {
        const code = apiErrorCode(error)
        const status = apiErrorStatus(error)
        const [detail] = apiErrorDetails(error)
        if (status === BAD_GATEWAY) setClientRequestId(crypto.randomUUID())
        if (code === 'PAYMENT_IN_PROGRESS' && detail !== undefined) {
          await navigate(generatePath(PAYMENT_RETURN_ROUTE, { paymentId: detail }))
          return
        }
        if (code === 'TERMS_CONSENT_REQUIRED') {
          setTermsVersion(Number(detail))
          return
        }
        if (code === 'BOOKING_BLOCKED_DEBT') {
          setOwedMinor(Number(detail))
          await refresh([getWalletGetWalletQueryKey()])
          return
        }
        const known = code === null ? undefined : REFUSALS[code]
        if (known !== undefined || status === NOT_FOUND) {
          setRefusal(known ?? 'offSale')
          return
        }
        if (code === 'CREDIT_CHANGED')
          await refresh([getMyProductOrdersGetShopQueryKey(), getWalletGetWalletQueryKey()])
        // The setting changed, or midnight passed, while the page stood open: the shop has the days as they are now.
        if (code?.startsWith('VALID_FROM_') === true) await refresh([getMyProductOrdersGetShopQueryKey()])
        const copy = code === null ? undefined : TOASTS[code]
        enqueueSnackbar(t(copy ?? errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
      },
    },
  })
  return {
    refusal,
    termsVersion,
    owedMinor,
    starting: start.isPending || leaving,
    buy: ({ productId, channel, acceptTermsVersion, creditMinor, validFrom }: BuyOptions) => {
      setRefusal(null)
      start.mutate({
        data: {
          clientRequestId,
          productId,
          channel,
          acceptTermsVersion,
          ...(creditMinor !== null && { credit: { expectedMinor: creditMinor } }),
          ...(validFrom !== null && { validFrom }),
        },
      })
    },
  }
}
