import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  bookingAvailabilityGetPrice,
  getBookingAvailabilityGetPriceMutationKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { watchesDelete, watchesSave } from 'src/api/endpoints/booking-watches/booking-watches'
import { bookingsHold } from 'src/api/endpoints/bookings/bookings'
import { getMeGetQueryKey, useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { BookingPickMode, CreateHoldDto, MeDto, SaveWatchDto } from 'src/api/model'

const PRICE_DEBOUNCE_MS = 200

export type PriceRequest = Omit<CreateHoldDto, 'resourceIds'> & { resourceIds: readonly string[] }

// The selection's price in the `courts` form (§18.3): the order total and the caller's checkout.
const priceQuery = ({ resourceIds, ...window }: PriceRequest) =>
  queryOptions({
    queryKey: [...getBookingAvailabilityGetPriceMutationKey(), 'picker', window, resourceIds],
    queryFn: ({ signal }) =>
      bookingAvailabilityGetPrice(
        { ...window, courts: resourceIds.map((resourceId) => ({ resourceId, addOns: [] })) },
        signal,
      ),
    staleTime: Infinity,
    retry: false,
  })

// The selection's price, asked 200 ms after the selection last changed; meanwhile the previous answer stays, so the
// total glides from it. `request` null: nothing is selected.
export const useSelectionPrice = (request: PriceRequest | null) => {
  const settled = useDebouncedValue(request && JSON.stringify(request), PRICE_DEBOUNCE_MS)
  const current = settled === null ? null : (JSON.parse(settled) as PriceRequest)
  return useQuery({
    ...priceQuery(current ?? { activityId: '', startsAt: '', minutes: 0, resourceIds: [] }),
    enabled: current !== null && request !== null,
    placeholderData: keepPreviousData,
  })
}

// "Pokračovat": the selection held as one order (§18.4); the picker opens its checkout.
export const useHoldSelection = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (selection: CreateHoldDto) => bookingsHold(selection),
    onSuccess: () => {
      invalidateAvailability(queryClient)
    },
  })
}

export const useWatchActions = () => {
  const queryClient = useQueryClient()
  const onSettled = () => {
    invalidateAvailability(queryClient)
  }
  const save = useMutation({ mutationFn: (watch: SaveWatchDto) => watchesSave(watch), onSettled })
  const stop = useMutation({ mutationFn: (watchId: string) => watchesDelete(watchId), onSettled })
  return { save, stop }
}

// The toggle's choice follows the account (`preferredPickMode`): saved on the tap, the cached profile updated.
export const useSavePickMode = () => {
  const queryClient = useQueryClient()
  const update = useMeUpdateProfile({
    mutation: {
      onSuccess: (profile) => {
        queryClient.setQueriesData<MeDto>({ queryKey: getMeGetQueryKey() }, (me) =>
          me?.profile ? { ...me, profile } : me,
        )
      },
    },
  })
  return (mode: BookingPickMode) => {
    update.mutate({ data: { preferredPickMode: mode } })
  }
}
