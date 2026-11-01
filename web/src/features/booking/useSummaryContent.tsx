import { useTranslation } from 'react-i18next'

import { useMoney } from 'src/centre/useMoney'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { useSelectionCheckout } from './useSelectionCheckout'

import type { lengthIssue, PickedSelection } from './pickedSelection'

export type SummaryContent = ReturnType<typeof useSummaryContent>

// What every summary of a selection shows: the total (gliding), the note that stops it (G2, G3, G12, G35), the
// button's label and whether it can go on, and each court's own price from the order quote.
export const useSummaryContent = (
  picked: PickedSelection,
  issue: ReturnType<typeof lengthIssue>,
  blocked: boolean,
  onCleared: () => void,
) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { price, state, proceed, pending, refusal } = useSelectionCheckout(picked, onCleared)
  const total =
    state === 'unpriced' ? (
      t('booking.summary.unpriced')
    ) : price.data ? (
      <NumberGlide value={price.data.totalMinor} format={money} step={MINOR_PER_MAJOR} />
    ) : null
  const hint = issue
    ? issue.kind === 'tooShort'
      ? t('booking.summary.tooShort', { minutes: issue.minutes })
      : t('booking.summary.lengths', { lengths: picked.activity.offeredMinutes.join(t('booking.summary.or')) })
    : state === 'unpriced'
      ? t('booking.summary.unpricedNote')
      : state === 'prepay'
        ? t('errors.ONLINE_PAYMENT_UNAVAILABLE')
        : state === 'onboarding'
          ? t('booking.summary.onboarding')
          : null
  const courtPrice = (resourceId: string) => {
    const court = price.data?.courts.find((candidate) => candidate.resourceId === resourceId)
    return court ? money(court.totalMinor) : null
  }
  return {
    total,
    hint,
    refusal,
    onboarding: state === 'onboarding',
    disabled: issue !== null || state === 'unpriced' || state === 'prepay' || blocked,
    pending,
    label:
      state === 'guest'
        ? t('booking.summary.signInContinue')
        : state === 'onboarding'
          ? t('booking.summary.completeProfile')
          : t('booking.summary.continue'),
    signInNote: state === 'guest' ? t('booking.summary.signInNote') : null,
    courtPrice,
    proceed,
  }
}
