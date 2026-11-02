import { useNavigate } from 'react-router'
import {
  keepPreviousData,
  queryOptions,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import {
  bookingAvailabilityGetPrice,
  getBookingAvailabilityGetPriceMutationKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { watchesDelete, watchesSave } from 'src/api/endpoints/booking-watches/booking-watches'
import { bookingsHold, bookingsRelease, getBookingsHoldMutationKey } from 'src/api/endpoints/bookings/bookings'
import { getMeGetQueryKey, useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { checkoutPath } from 'src/utils/bookingPaths'

import { useHeldOrderStore } from './booking.store'

import type { BookingPickMode, CreateHoldDto, HoldItemDto, MeDto, SaveWatchDto } from 'src/api/model'

const PRICE_DEBOUNCE_MS = 200

// A selection as the api takes it: each court with its own start and length (the calendar's blocks; in time slots
// mode every court shares the chip's).
export type PriceRequest = { activityId: string; items: readonly HoldItemDto[] }

// The selection's price in the `courts` form: each court its own window, the order total and the caller's checkout.
// The top-level window is the first court's (the api's default for the others).
const priceQuery = ({ activityId, items }: PriceRequest) =>
  queryOptions({
    queryKey: [...getBookingAvailabilityGetPriceMutationKey(), 'picker', activityId, items],
    queryFn: ({ signal }) =>
      bookingAvailabilityGetPrice(
        {
          activityId,
          startsAt: items[0]?.startsAt ?? '',
          minutes: items[0]?.minutes ?? 0,
          courts: items.map(({ resourceId, startsAt, minutes }) => ({ resourceId, startsAt, minutes, addOns: [] })),
        },
        signal,
      ),
    // A time without a price is asked again when it is picked again: the centre may have priced it meanwhile.
    staleTime: ({ state }) => (state.data?.priced === false ? 0 : Infinity),
    retry: false,
  })

// The hold: one window for every court takes the `resourceIds` shorthand (time slots), else one item per court.
export const holdBody = ({ activityId, items }: PriceRequest): CreateHoldDto => {
  const [first] = items
  const shared =
    first !== undefined && items.every((item) => item.startsAt === first.startsAt && item.minutes === first.minutes)
  return shared
    ? {
        activityId,
        startsAt: first.startsAt,
        minutes: first.minutes,
        resourceIds: items.map((item) => item.resourceId),
      }
    : { activityId, items: [...items] }
}

// The selection's price, asked 200 ms after the selection last changed; meanwhile the previous answer stays, so the
// total glides from it. `request` null: nothing is selected.
export const useSelectionPrice = (request: PriceRequest | null) => {
  const settled = useDebouncedValue(request && JSON.stringify(request), PRICE_DEBOUNCE_MS)
  const current = settled === null ? null : (JSON.parse(settled) as PriceRequest)
  const query = useQuery({
    ...priceQuery(current ?? { activityId: '', items: [] }),
    enabled: current !== null && request !== null,
    placeholderData: keepPreviousData,
  })
  // `matches`: the answer is for the selection shown now, not the one before it (the debounce, a kept answer).
  return { query, matches: settled !== null && settled === JSON.stringify(request) && !query.isPlaceholderData }
}

// "Pokračovat": the selection held as one order (§18.4), then its checkout. The order this picker held before is
// released first. The navigation is the mutation's own, so a hold answered after the dock unmounted still opens it.
export const useHoldSelection = () => {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationKey: getBookingsHoldMutationKey(),
    mutationFn: async (selection: CreateHoldDto) => {
      const { orderId, remember } = useHeldOrderStore.getState()
      if (orderId !== null) {
        await bookingsRelease(orderId).catch(() => undefined)
        remember(null)
      }
      return bookingsHold(selection)
    },
    onSuccess: (order) => {
      useHeldOrderStore.getState().remember(order.orderId)
      invalidateAvailability(queryClient)
      void navigate(checkoutPath(order.orderId))
    },
  })
}

// True while a hold is on its way: the picker takes no taps meanwhile.
export const useHolding = () => useIsMutating({ mutationKey: getBookingsHoldMutationKey() }) > 0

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
