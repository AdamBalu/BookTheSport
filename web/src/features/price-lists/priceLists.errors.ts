import { z } from 'zod'

import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'
import { formatLocalDate } from 'src/utils/localTime'

import type { TFunction } from 'i18next'

const OPEN_END = 'open'

// PRICE_LIST_SUPERSEDED's positional details (api error.dto.ts): ['ends_early', first uncovered date, its validTo or
// 'open'] or ['filter_changed']; none when the predecessor can no longer be superseded.
const endsEarly = z.tuple([z.literal('ends_early'), z.iso.date(), z.union([z.iso.date(), z.literal(OPEN_END)])])
const filterChanged = z.tuple([z.literal('filter_changed')])

export type SupersedeProblem = { field: 'validTo' | 'filter'; message: string }

// The supersede rule a publish broke, as the copy of the field it concerns; null for any other error.
export const supersedeProblem = (error: unknown, t: TFunction, locale: string): SupersedeProblem | null => {
  if (apiErrorCode(error) !== 'PRICE_LIST_SUPERSEDED') return null
  const details = apiErrorDetails(error)
  const early = endsEarly.safeParse(details)
  if (early.success) {
    const end = early.data[2]
    return {
      field: 'validTo',
      message:
        end === OPEN_END
          ? t('priceLists.problem.endsEarlyOpen')
          : t('priceLists.problem.endsEarly', { date: formatLocalDate(end, locale, true) }),
    }
  }
  return filterChanged.safeParse(details).success
    ? { field: 'filter', message: t('priceLists.problem.filterChanged') }
    : null
}
