import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import { usePanelRefresh } from './usePanelRefresh'

import type { ReceptionBookingDto } from 'src/api/model'

type FeeWriteOptions = {
  bookingId: string
  // Someone else changed the booking: the dialog closes and the panel says so (G-R23).
  onChanged: () => void
  onClose: () => void
  onWritten?: () => void
}

// What a no-show and a staff cancel share: the confirm beat, then the answered panel; FEE_CHANGED keeps the dialog with
// the new fee to confirm again (G-R23), BOOKING_CHANGED closes it over a refreshed panel, a refund the api refused
// locks the dialog (G-R22).
export const useFeeWrite = ({ bookingId, onChanged, onClose, onWritten }: FeeWriteOptions) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { written, reload } = usePanelRefresh()
  const beat = useConfirmBeat()
  const [changedFee, setChangedFee] = useState<number | null>(null)
  const [refused, setRefused] = useState<'denied' | 'unavailable' | null>(null)

  const reset = () => {
    setChangedFee(null)
    setRefused(null)
  }

  return {
    beat,
    changedFee,
    refused,
    close: () => {
      reset()
      onClose()
    },
    onSuccess: (booking: ReceptionBookingDto) => {
      beat.play(() => {
        written(booking)
        onWritten?.()
        reset()
        onClose()
      })
    },
    onError: (error: unknown) => {
      const code = apiErrorCode(error)
      if (code === 'FEE_CHANGED') {
        const [fee] = apiErrorDetails(error)
        setChangedFee(fee === undefined ? null : Number(fee))
        reload(bookingId)
      } else if (code === 'REFUND_UNAVAILABLE') {
        setRefused('unavailable')
      } else if (code === 'FORBIDDEN') {
        setRefused('denied')
      } else if (code === 'BOOKING_CHANGED') {
        reload(bookingId)
        reset()
        onClose()
        onChanged()
      } else {
        // The shared copy of this code speaks to a customer online.
        enqueueSnackbar(
          t(code === 'CANCELLATION_NOT_ALLOWED' ? 'receptionBooking.cancel.notAllowed' : errorMessageKey(error)),
          {
            variant: 'error',
          },
        )
        reload(bookingId)
        reset()
        onClose()
      }
    },
  }
}
