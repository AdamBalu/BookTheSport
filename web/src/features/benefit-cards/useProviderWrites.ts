import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'

import {
  getBenefitProvidersGetAllQueryKey,
  useBenefitProvidersSetCoverage,
  useBenefitProvidersUpdate,
} from 'src/api/endpoints/benefit-providers/benefit-providers'
import { getBenefitReportGetQueryKey } from 'src/api/endpoints/benefit-report/benefit-report'
import { getBookingRulesGetQueryKey } from 'src/api/endpoints/booking-rules/booking-rules'
import {
  getCalendarGetDayQueryKey,
  getCalendarGetWeekQueryKey,
} from 'src/api/endpoints/reception-calendar/reception-calendar'
import { describeSaveError } from 'src/components/fieldSave/describeSaveError'
import { apiErrorCode } from 'src/utils/apiError'

import type { BenefitProviderDto, BenefitProvidersDto, UpdateBenefitProviderDto } from 'src/api/model'
import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'

// One provider's writes. The answer becomes the list's row; the report reads the name, the calendar's blocks the mark
// and the rules whether "Vypnuto" is still allowed. A refusal reloads the list too: check-in may have been turned off,
// or a sport archived, in another session.
export const useProviderWrites = (providerId: string) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const listKey = getBenefitProvidersGetAllQueryKey()
  const mutation = {
    onSuccess: (answer: BenefitProviderDto) => {
      queryClient.setQueryData<BenefitProvidersDto>(
        listKey,
        (list) =>
          list && {
            ...list,
            providers: list.providers.map((provider) => (provider.id === answer.id ? answer : provider)),
          },
      )
      for (const queryKey of [
        getBenefitReportGetQueryKey(),
        getBookingRulesGetQueryKey(),
        getCalendarGetDayQueryKey(),
        getCalendarGetWeekQueryKey(),
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: listKey })
    },
  }
  const update = useBenefitProvidersUpdate({ mutation })
  const coverage = useBenefitProvidersSetCoverage({ mutation })

  return {
    update: (data: UpdateBenefitProviderDto) => update.mutateAsync({ providerId, data }),
    setCoverage: (activityId: string, minutesPerCard: number | null) =>
      coverage.mutateAsync({ providerId, activityId, data: { minutesPerCard } }),
    describe: (error: unknown): FieldSaveError =>
      apiErrorCode(error) === 'BENEFIT_NEEDS_CHECK_IN'
        ? { message: t('benefitCards.provider.needsCheckIn'), action: 'fix' }
        : describeSaveError(t, error),
  }
}
export type ProviderWrites = ReturnType<typeof useProviderWrites>
