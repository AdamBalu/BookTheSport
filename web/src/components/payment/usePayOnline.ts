import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getMyBookingsGetAllQueryKey } from 'src/api/endpoints/my-bookings/my-bookings'
import { usePayLaterPayDebts, usePayLaterPayOrder } from 'src/api/endpoints/payments/payments'
import { PAYMENT_RETURN_ROUTE } from 'src/app/routes'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { leavePage } from 'src/utils/leavePage'

import type { ErrorCode, PaymentStartDto } from 'src/api/model'

const REFUSAL_COPY: Partial<Record<ErrorCode, string>> = {
  NOTHING_DUE: 'payOnline.nothingDue',
  BOOKING_BLOCKED: 'payOnline.blocked',
  PAYMENT_METHOD_UNAVAILABLE: 'payOnline.unavailable',
  COMPANY_INCOMPLETE: 'payOnline.unavailable',
}

// Paying later, from a booking or the debt notice (payments design §2.12): the amount is the server's, and the answer
// sends the customer to the gateway. A live payment found instead is shown on its return page, which reads what became
// of it and has the way back to the gateway. `leaving` holds the button until the page unloads; the back button can restore this page from the cache.
export const usePayOnline = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false)
    }
    window.addEventListener('pageshow', restored)
    return () => {
      window.removeEventListener('pageshow', restored)
    }
  }, [])

  const mutation = {
    onSuccess: ({ redirectUrl }: PaymentStartDto) => {
      setLeaving(true)
      leavePage(redirectUrl)
    },
    onError: (error: unknown) => {
      const code = apiErrorCode(error)
      const [live] = apiErrorDetails(error)
      if (code === 'PAYMENT_IN_PROGRESS' && live !== undefined) {
        void navigate(generatePath(PAYMENT_RETURN_ROUTE, { paymentId: live }))
        return
      }
      if (code === 'NOTHING_DUE') {
        void queryClient.invalidateQueries({ queryKey: getMyBookingsGetAllQueryKey() })
        invalidateAvailability(queryClient)
      }
      const copy = code === null ? undefined : REFUSAL_COPY[code]
      enqueueSnackbar(t(copy ?? errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    },
  }
  const order = usePayLaterPayOrder({ mutation })
  const debts = usePayLaterPayDebts({ mutation })

  return {
    paying: order.isPending || debts.isPending || leaving,
    payOrder: (orderId: string) => {
      order.mutate({ orderId, data: { channel: 'all' } })
    },
    payDebts: () => {
      debts.mutate({ data: { channel: 'all' } })
    },
  }
}
