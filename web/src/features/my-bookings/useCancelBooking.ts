import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import {
  getMyBookingsGetAllQueryKey,
  getMyBookingsGetQueryKey,
  getMyOrdersGetAllQueryKey,
  getMyOrdersGetQueryKey,
  useMyBookingsCancel,
} from 'src/api/endpoints/my-bookings/my-bookings'
import { motion } from 'src/app/motion'
import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import type { MyBookingDto } from 'src/api/model'

// The confirm button shows "Zrušeno" for a moment before the sheet closes (mockup data-confirm).
const DONE_MS = motion.enter * 2

// The cancel sheet's submit (§9, G26): the shown fee is the expected fee; FEE_CHANGED re-reads the booking and keeps
// the sheet open with the new amount. Success updates the booking, both lists, its order (the confirmed page drops
// the court's code), the order's other courts and every picker read (the court is free again). With no court of the
// order left to take place, the customer goes back to the list (owner, 2026-11-03); the answer's `siblings` says so.
export const useCancelBooking = (booking: MyBookingDto, onClose: () => void) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const cancel = useMyBookingsCancel()
  const [feeChanged, setFeeChanged] = useState(false)
  const [done, setDone] = useState(false)
  // A second tap before the first answer re-renders the sheet would send a second cancel (breaker C1): the ref holds at once.
  const sending = useRef(false)
  const detailKey = getMyBookingsGetQueryKey(booking.id)
  const orderKey = getMyOrdersGetQueryKey(booking.orderId)

  const settle = (cancelled: MyBookingDto) => {
    onClose()
    queryClient.setQueryData(detailKey, cancelled)
    void queryClient.invalidateQueries({ queryKey: getMyBookingsGetAllQueryKey() })
    void queryClient.invalidateQueries({ queryKey: getMyOrdersGetAllQueryKey() })
    void queryClient.invalidateQueries({ queryKey: orderKey })
    for (const sibling of booking.siblings)
      void queryClient.invalidateQueries({ queryKey: getMyBookingsGetQueryKey(sibling.id) })
    invalidateAvailability(queryClient)
    enqueueSnackbar(t('myBookings.cancel.done'), { variant: 'success' })
    if (cancelled.siblings.length === 0) void navigate(MY_BOOKINGS_ROUTE, { replace: true })
  }

  const submit = (expectedFeeMinor: number) => {
    if (sending.current) return
    sending.current = true
    cancel.mutate(
      { bookingId: booking.id, data: { expectedFeeMinor } },
      {
        onSuccess: (cancelled) => {
          setDone(true)
          setTimeout(() => {
            settle(cancelled)
          }, DONE_MS)
        },
        onError: (error) => {
          sending.current = false
          if (apiErrorCode(error) === 'FEE_CHANGED') {
            setFeeChanged(true)
            void queryClient.invalidateQueries({ queryKey: detailKey })
            void queryClient.invalidateQueries({ queryKey: orderKey })
            return
          }
          onClose()
          void queryClient.invalidateQueries({ queryKey: detailKey })
          void queryClient.invalidateQueries({ queryKey: orderKey })
          enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
        },
      },
    )
  }

  return { submit, pending: cancel.isPending, done, feeChanged }
}
