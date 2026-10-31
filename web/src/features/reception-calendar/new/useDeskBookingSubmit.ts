import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getCustomerCardGetQueryOptions } from 'src/api/endpoints/customer-desk/customer-desk'
import { getQuotesDeskQuoteQueryKey } from 'src/api/endpoints/quotes/quotes'
import {
  getDeskBookingsPayLaterQueryKey,
  useDeskBookingsCreate,
} from 'src/api/endpoints/reception-bookings/reception-bookings'
import { useDeskBookingRefresh } from 'src/components/booking-fees/useDeskBookingRefresh'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import { pickedFromCard } from './newBooking.model'

import type { NewBookingValues } from './newBooking.schema'
import type { UseFormSetError, UseFormSetValue } from 'react-hook-form'
import type { CreateDeskBookingDto, DeskPayment, ReceptionBookingDto } from 'src/api/model'

type SubmitOptions = {
  setValue: UseFormSetValue<NewBookingValues>
  setError: UseFormSetError<NewBookingValues>
  // The slot as the toast names it ("Kurt 3 v 17:00").
  slotLabel: (resourceIds: readonly string[]) => { resource: string; time: string }
  onDone: (booking: ReceptionBookingDto, payment: DeskPayment) => void
}

// POST /reception/bookings and every answer the dialog handles in place (G-R14, G-R16): the slot just taken (the
// toast, the grids refreshed, the taken courts marked until the selection changes), the price changed (the banner, a fresh quote),
// a merged profile (its survivor picked instead, the rest kept), an invalid walk-in phone (on the field), pay later
// no longer allowed; success plays the confirm beat before `onDone`.
export const useDeskBookingSubmit = ({ setValue, setError, slotLabel, onDone }: SubmitOptions) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useDeskBookingRefresh()
  const beat = useConfirmBeat()
  const create = useDeskBookingsCreate()
  const [takenCourts, setTakenCourts] = useState<{ resourceIds: string[]; startsAt: string } | null>(null)
  const [changedTotal, setChangedTotal] = useState<number | null>(null)

  const swapToSurvivor = async (survivorId: string) => {
    const card = await queryClient.query(getCustomerCardGetQueryOptions(survivorId))
    const survivor = pickedFromCard(card)
    setValue('customer', survivor)
    enqueueSnackbar(t('receptionBooking.new.merged', { name: `${survivor.firstName} ${survivor.lastName}` }), {
      variant: 'info',
    })
  }

  const submit = (body: CreateDeskBookingDto) => {
    setChangedTotal(null)
    create.mutate(
      { data: body },
      {
        onSuccess: (booking) => {
          refresh(booking.customer.id)
          beat.play(() => {
            onDone(booking, body.payment)
          })
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          const details = apiErrorDetails(error)
          const [detail] = details
          if (code === 'SLOT_TAKEN' || code === 'SLOT_UNAVAILABLE') {
            // The refusal names the courts; without a name every court of the request is suspect.
            const resourceIds = details.length > 0 ? details : (body.courts ?? []).map((court) => court.resourceId)
            setTakenCourts({ resourceIds, startsAt: body.startsAt })
            refresh(null)
            enqueueSnackbar(
              code === 'SLOT_TAKEN'
                ? t('receptionBooking.new.takenToast', slotLabel(resourceIds))
                : t('receptionBooking.new.unavailableToast'),
              { variant: 'error' },
            )
          } else if (code === 'PRICE_CHANGED') {
            setChangedTotal(detail === undefined ? null : Number(detail))
            void queryClient.invalidateQueries({ queryKey: getQuotesDeskQuoteQueryKey().slice(0, 2) })
          } else if (code === 'CUSTOMER_MERGED' && detail) {
            void swapToSurvivor(detail).catch(() => {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            })
          } else if (code === 'INVALID_PHONE') {
            setError('walkIn.phone', { message: 'errors.INVALID_PHONE' }, { shouldFocus: true })
          } else {
            if (code === 'PAYMENT_METHOD_UNAVAILABLE')
              void queryClient.invalidateQueries({ queryKey: getDeskBookingsPayLaterQueryKey() })
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          }
        },
      },
    )
  }

  return { submit, pending: create.isPending, beat, takenCourts, changedTotal }
}
