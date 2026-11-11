import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useLocation, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getBookingAvailabilityGetPriceMutationKey } from 'src/api/endpoints/booking-availability/booking-availability'
import { PROFILE_COMPLETE_ROUTE } from 'src/app/routes'
import { returnPath } from 'src/auth/returnTo'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { apiErrorCode, apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { mustPrepay } from 'src/utils/mustPrepay'

import { holdBody, useHoldSelection, useSelectionPrice } from './booking.queries'
import { lengthIssue, type PickedSelection } from './pickedSelection'

const RESTORED = 'restored=1'

// The way back to this exact selection after sign-in or onboarding (G1, §18.7 restore params), marked as restored.
const restorePath = (pathname: string, search: string) => {
  const path = returnPath(pathname, search)
  return path.includes(RESTORED) ? path : `${path}${path.includes('?') ? '&' : '?'}${RESTORED}`
}

type SummaryState = 'guest' | 'onboarding' | 'unpriced' | 'prepay' | 'ready'

// The dock's price and what "Pokračovat" can do for this caller: sign in (G1), complete the profile (G12), nothing
// online (unpriced G3, prepayment G12), or hold the selection and open its checkout. Hold refusals: a taken time is a
// toast and a refreshed day (G12, G37), the court limit a line in the dock (G35), a block refreshes the day's card, and
// a price gone since the preview asks the price again, which moves the dock to unpriced (G3).
export const useSelectionCheckout = (picked: PickedSelection | null, onCleared: () => void) => {
  const { voucherCodes } = useCentre().offers
  const { t } = useTranslation()
  const auth = useAuth()
  const me = useMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { pathname, search } = useLocation()
  const { signIn } = useAuthActions()
  const { enqueueSnackbar } = useSnackbar()
  const hold = useHoldSelection()
  const [refusal, setRefusal] = useState<{ key: string; message: string } | null>(null)
  // A block at a length the activity does not offer is not priced: the dock asks for an offered length instead, and
  // the api refuses a block past 480 minutes outright (owner 2026-11-11: a 10-hour block flooded it with 400s).
  const request =
    picked && lengthIssue(picked.activity.offeredMinutes, picked.blocks) === null
      ? {
          activityId: picked.activity.id,
          items: picked.blocks.map(({ id, startsAt, minutes }) => ({ resourceId: id, startsAt, minutes })),
        }
      : null
  const { query, matches } = useSelectionPrice(request)
  const price = query.data?.priced ? query.data : undefined
  const requestKey = JSON.stringify(request)
  const back = restorePath(pathname, search)
  const guest = !auth.isLoading && !auth.isAuthenticated
  const state: SummaryState =
    matches && query.data?.priced === false
      ? 'unpriced'
      : guest
        ? 'guest'
        : me.data?.profile === null
          ? 'onboarding'
          : matches && mustPrepay(price?.checkout, voucherCodes)
            ? 'prepay'
            : 'ready'

  const refused = (error: unknown) => {
    const code = apiErrorCode(error)
    const details = apiErrorDetails(error)
    if (code === 'PROFILE_NOT_FOUND') {
      void navigate(`${PROFILE_COMPLETE_ROUTE}?${new URLSearchParams({ returnTo: back }).toString()}`)
      return
    }
    if (code === 'HOLD_LIMIT_REACHED' || code === 'ONLINE_PAYMENT_UNAVAILABLE') {
      setRefusal({ key: requestKey, message: t(`errors.${code}`, { count: Number(details[0] ?? 0) }) })
      return
    }
    invalidateAvailability(queryClient)
    if (code === 'PRICE_UNAVAILABLE')
      void queryClient.invalidateQueries({ queryKey: getBookingAvailabilityGetPriceMutationKey() })
    if (code === 'SLOT_TAKEN' && picked) {
      const names = picked.blocks.filter(({ id }) => details.includes(id)).map(({ name }) => name)
      enqueueSnackbar(
        picked.blocks.length > 1 && names.length > 0
          ? t('booking.toast.takenCourts', { resources: names.join(', ') })
          : t('booking.toast.taken'),
        { variant: 'warning' },
      )
      onCleared()
      return
    }
    if (code === 'SLOT_UNAVAILABLE') onCleared()
    enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
  }

  const proceed = () => {
    if (!picked) return
    if (state === 'guest') {
      signIn(back).catch(() => {
        enqueueSnackbar(t('auth.signInUnavailable'), { variant: 'error' })
      })
      return
    }
    if (state === 'onboarding') {
      void navigate(`${PROFILE_COMPLETE_ROUTE}?${new URLSearchParams({ returnTo: back }).toString()}`)
      return
    }
    if (request) hold.mutate(holdBody(request), { onError: refused })
  }

  return {
    price,
    state,
    proceed,
    pending: hold.isPending,
    refusal: refusal?.key === requestKey ? refusal.message : null,
  }
}
