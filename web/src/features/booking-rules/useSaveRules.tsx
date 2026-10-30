import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import {
  getBookingAvailabilityGetDayQueryKey,
  getBookingAvailabilityGetSlotsQueryKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import {
  getBookingRulesGetQueryKey,
  getBookingRulesGetQueryOptions,
  useBookingRulesSave,
} from 'src/api/endpoints/booking-rules/booking-rules'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'

import { parsePercent, PERCENT_MAX } from './bookingRules.format'
import { type BookingRulesValues, toRulesBody } from './bookingRules.schema'
import { ReloadToastAction } from './ReloadToastAction'

import type { UseFormSetError } from 'react-hook-form'
import type { BookingRulesDto } from 'src/api/model'

const NO_SHOW = 'noShow'
const DEPOSIT_FIELD = 'lateCancel.depositMinor '

// The cells a refused save names: INVALID_CANCELLATION_TIERS lists the tiers it refused (by position, or "noShow"),
// each ringed on its fee when that is over 100 %, else on its threshold (a duplicate); a rule switched on without a
// deposit is a VALIDATION_FAILED on the deposit. Without details the toast says it alone.
const markRefused = (error: unknown, form: BookingRulesValues, setError: UseFormSetError<BookingRulesValues>) => {
  const code = apiErrorCode(error)
  const details = apiErrorDetails(error)
  if (code === 'INVALID_CANCELLATION_TIERS') {
    for (const detail of details) {
      if (detail === NO_SHOW) {
        setError('noShowFee', { message: 'bookingRules.validation.percent' })
        continue
      }
      const index = Number(detail)
      const tier = form.tiers[index]
      if (!tier) continue
      const overPercent = tier.feeKind === 'percent' && (parsePercent(tier.fee) ?? 0) > PERCENT_MAX
      if (overPercent)
        setError(`tiers.${String(index)}.fee` as `tiers.${number}.fee`, { message: 'bookingRules.validation.percent' })
      else
        setError(`tiers.${String(index)}.beforeStart` as `tiers.${number}.beforeStart`, {
          message: 'bookingRules.tiers.duplicate',
        })
    }
  }
  if (code === 'VALIDATION_FAILED' && details.some((detail) => detail.startsWith(DEPOSIT_FIELD))) {
    setError('deposit', { message: 'bookingRules.lateCancel.depositRequired' })
  }
}

// "Uložit změny": the whole form in one PUT. The answer replaces the cached rules; the booking reads that show the
// pay-later choice and the repeat-canceller block are refetched. A failure keeps the edits and shows the api's copy;
// a save that lost a race (409 CONFLICT) stays on screen until "Načíst znovu" hands the saved rules to `onReloaded`.
export const useSaveRules = (
  setError: UseFormSetError<BookingRulesValues>,
  onReloaded: (rules: BookingRulesDto) => void,
) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const save = useBookingRulesSave()
  const reload = () => {
    void queryClient.query({ ...getBookingRulesGetQueryOptions(), staleTime: 0 }).then(onReloaded)
  }
  return {
    isPending: save.isPending,
    mutate: (form: BookingRulesValues, { onSuccess }: { onSuccess: (saved: BookingRulesDto) => void }) => {
      save.mutate(
        { data: toRulesBody(form, i18n.language) },
        {
          onSuccess: (saved) => {
            queryClient.setQueryData(getBookingRulesGetQueryKey(), saved)
            for (const queryKey of [getBookingAvailabilityGetDayQueryKey(), getBookingAvailabilityGetSlotsQueryKey()]) {
              void queryClient.invalidateQueries({ queryKey })
            }
            onSuccess(saved)
          },
          onError: (error) => {
            markRefused(error, form, setError)
            const conflict = apiErrorCode(error) === 'CONFLICT'
            enqueueSnackbar(t(errorMessageKey(error)), {
              variant: 'error',
              ...(conflict && {
                persist: true,
                action: (id) => <ReloadToastAction id={id} onReload={reload} />,
              }),
            })
          },
        },
      )
    },
  }
}
