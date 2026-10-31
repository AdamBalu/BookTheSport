import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCheckInCheckIn } from 'src/api/endpoints/check-in/check-in'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { leavesCardRemainder } from './leavesCardRemainder'
import { useCheckInRefresh } from './useCheckInRefresh'
import { useOncePerVersion } from './useOncePerVersion'

import type { CheckInLookup, ShownCheckIn } from './useCheckInLookup'
import type { CheckInBenefitCardDto } from 'src/api/model'

// "Odbavit": the shown version of the scanned booking and of each ticked court in one request. A refusal means what was
// shown is out of date, so the view is read again and says so (G-K8); under "Vypnuto" the off state takes over. The
// write refreshes the other views even when another code has replaced the result meanwhile.
export const useCheckIn = (lookup: CheckInLookup, onDone?: () => void) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCheckInRefresh()
  const beat = useConfirmBeat()
  const once = useOncePerVersion()
  const mutation = useCheckInCheckIn({
    mutation: {
      onSettled: (view, _error, { bookingId, data }) => {
        lookup.endWrite()
        refresh([bookingId, ...data.siblings.map((sibling) => sibling.bookingId)], view?.customer.id ?? null)
      },
    },
  })

  return {
    done: beat.done,
    pending: mutation.isPending,
    checkIn: (
      shown: ShownCheckIn,
      siblings: readonly { bookingId: string; expectedVersion: number }[],
      benefitCards: readonly CheckInBenefitCardDto[] = [],
    ) => {
      const { view, via } = shown
      if (!once.claim(view.bookingId, view.version)) return
      const mine = lookup.beginWrite()
      mutation.mutate(
        {
          bookingId: view.bookingId,
          data: {
            expectedVersion: view.version,
            via,
            siblings: [...siblings],
            ...(benefitCards.length > 0 ? { benefitCards: [...benefitCards] } : {}),
          },
        },
        {
          onSuccess: (fresh) => {
            if (!lookup.isCurrent(mine)) return
            lookup.show({ view: fresh, acted: true })
            beat.play(() => {
              if (!leavesCardRemainder(fresh)) onDone?.()
            })
          },
          onError: (error) => {
            once.release()
            if (!lookup.isCurrent(mine)) return
            const code = apiErrorCode(error)
            if (code === 'CHECK_IN_OFF') {
              lookup.off()
              return
            }
            if (code !== 'BOOKING_CHANGED' && code !== 'CHECK_IN_NOT_ALLOWED')
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            lookup.reload({ bookingId: view.bookingId }, { note: 'changed' })
          },
        },
      )
    },
  }
}
