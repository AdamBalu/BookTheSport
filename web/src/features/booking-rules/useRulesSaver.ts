import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import {
  getBookingAvailabilityGetDayQueryKey,
  getBookingAvailabilityGetSlotsQueryKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { getBookingRulesGetQueryKey, useBookingRulesSave } from 'src/api/endpoints/booking-rules/booking-rules'
import { useSaveQueue } from 'src/components/fieldSave/useSaveQueue'
import { apiErrorCode, apiErrorDetails, errorMessageKey, isTransientError } from 'src/utils/apiError'

import { type SavedRules, toSavedRules } from './bookingRules.saved'

import type { BookingRulesDto } from 'src/api/model'
import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'

// class-validator names the property path first ("lateCancel.depositMinor must be …").
const DEPOSIT_FIELD = /^\s*lateCancel\.depositMinor(?![\w.])/

// The rules as last saved, and the one way to change them: `apply` runs a change of that state as a whole-form PUT,
// after every save committed before it (the api takes the whole form, so each field sends the saved state plus its own
// change). The answer becomes the saved state and the cache; the booking reads that show the pay-later choice and the
// repeat-canceller block are refetched.
export const useRulesSaver = (rules: BookingRulesDto) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const enqueue = useSaveQueue()
  const saved = useRef<SavedRules>(toSavedRules(rules))
  const mutation = useBookingRulesSave({
    mutation: {
      onSuccess: (answer) => {
        queryClient.setQueryData(getBookingRulesGetQueryKey(), answer)
        for (const queryKey of [getBookingAvailabilityGetDayQueryKey(), getBookingAvailabilityGetSlotsQueryKey()]) {
          void queryClient.invalidateQueries({ queryKey })
        }
      },
    },
  })

  return {
    saved: () => saved.current,
    apply: (change: (state: SavedRules) => SavedRules) =>
      enqueue(async () => {
        const next = change(saved.current)
        const answer = await mutation.mutateAsync({ data: next.body })
        saved.current = { ...toSavedRules(answer), tierKeys: next.tierKeys }
      }),
    // The X of a failed save: a network or server failure is tried again, a concurrent change reloads the page, and a
    // value the api refused returns to its field with the api's copy.
    describe: (error: unknown): FieldSaveError => {
      const code = apiErrorCode(error)
      if (code === 'CONFLICT') return { message: t('bookingRules.conflict'), action: 'reload' }
      if (isTransientError(error)) return { message: t('components.fieldSave.failed'), action: 'retry' }
      if (code === 'VALIDATION_FAILED' && apiErrorDetails(error).some((detail) => DEPOSIT_FIELD.test(detail))) {
        return { message: t('bookingRules.lateCancel.depositRequired'), action: 'fix' }
      }
      return { message: t(errorMessageKey(error)), action: 'fix' }
    },
  }
}
