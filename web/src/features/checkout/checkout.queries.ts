import { keepPreviousData, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  getBookingAvailabilityGetActivitiesQueryKey,
  getBookingAvailabilityGetDayQueryKey,
  getBookingAvailabilityGetDaysQueryKey,
  getBookingAvailabilityGetPriceMutationKey,
  getBookingAvailabilityGetSlotsQueryKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { getBookingsHoldMutationKey } from 'src/api/endpoints/bookings/bookings'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { apiErrorCode } from 'src/utils/apiError'

import {
  bookingAvailabilityGetOrderPrice,
  bookingsGetOrder,
  bookingsHoldOrder,
  type CourtAddOnReqDto,
  type CreateOrderHoldDto,
  type HeldOrderDto,
  type OrderPriceRequestDto,
} from './orders.api'

import type { QueryClient } from '@tanstack/react-query'
import type { ErrorCode } from 'src/api/model'

const PRICE_DEBOUNCE_MS = 200

// The chosen add-ons of each booking of the order (bookingId → its add-ons, in one order).
export type OrderAddOns = Record<string, CourtAddOnReqDto[]>

// `deadline` 0: released or ran out; `confirmed`: the order was confirmed from this page.
export type Checkout = { order: HeldOrderDto; deadline: number; confirmed: boolean }

// The price check is a read over the POST route; one request is one quote, so its answer is kept until the
// confirmation says otherwise (PRICE_CHANGED invalidates it).
export const priceQuery = (request: OrderPriceRequestDto) =>
  queryOptions({
    queryKey: [...getBookingAvailabilityGetPriceMutationKey(), request],
    queryFn: ({ signal }) => bookingAvailabilityGetOrderPrice(request, signal),
    staleTime: Infinity,
  })

// The order's quote request in `courts` form (§18.3), the courts in the order's display order.
const orderPriceRequest = (order: HeldOrderDto, addOns: OrderAddOns): OrderPriceRequestDto => ({
  activityId: order.activity.id,
  startsAt: order.startsAt,
  minutes: order.minutes,
  courts: order.bookings.map(({ id, resource }) => ({ resourceId: resource.id, addOns: addOns[id] ?? [] })),
})

// A hold, a release and a confirmation change the free time every picker read shows.
export const invalidateAvailability = (queryClient: QueryClient) => {
  for (const queryKey of [
    getBookingAvailabilityGetActivitiesQueryKey(),
    getBookingAvailabilityGetDaysQueryKey(),
    getBookingAvailabilityGetDayQueryKey(),
    getBookingAvailabilityGetSlotsQueryKey(),
  ])
    void queryClient.invalidateQueries({ queryKey })
}

// The deadline is on this device's clock, from the api's own `serverNow`, so a skewed clock does not matter.
const checkoutOf = (order: HeldOrderDto): Checkout => ({
  order,
  deadline: Date.now() + Date.parse(order.holdExpiresAt) - Date.parse(order.serverNow),
  confirmed: false,
})

// The order checkout shows: read once per page (`GET /bookings/orders/:orderId` on a reload), never refetched by the
// cache, so the countdown keeps its deadline; the hold seeds it.
const checkoutQuery = (orderId: string) =>
  queryOptions({
    queryKey: ['checkout', orderId],
    queryFn: async ({ signal }) => checkoutOf(await bookingsGetOrder(orderId, signal)),
    staleTime: Infinity,
    retry: false,
  })

// The hold of a selection: one per visit of the entry (a history entry), never retried or refetched, each run a new
// hold. There is no event to fire a mutation from, and an effect would hold twice.
const holdQuery = (selection: CreateOrderHoldDto, visit: string, queryClient: QueryClient) =>
  queryOptions({
    queryKey: [...getBookingsHoldMutationKey(), selection, visit],
    queryFn: async () => {
      const order = await bookingsHoldOrder(selection)
      queryClient.setQueryData(checkoutQuery(order.orderId).queryKey, checkoutOf(order))
      queryClient.setQueryData(priceQuery(orderPriceRequest(order, {})).queryKey, order.price)
      invalidateAvailability(queryClient)
      return order.orderId
    },
    staleTime: Infinity,
    retry: false,
  })

// Checkout's entry (G12): the price check first, so a customer who must prepay is told so before any hold is made.
export const useCheckoutStart = (selection: CreateOrderHoldDto, visit: string) => {
  const queryClient = useQueryClient()
  const check = useQuery(
    priceQuery({
      activityId: selection.activityId,
      startsAt: selection.startsAt,
      minutes: selection.minutes,
      courts: selection.resourceIds.map((resourceId) => ({ resourceId, addOns: [] })),
    }),
  )
  const prepay = check.data?.checkout?.remainderMethods.length === 0
  const hold = useQuery({ ...holdQuery(selection, visit, queryClient), enabled: check.isSuccess && !prepay })
  return { check, prepay, hold }
}

export const useCheckout = (orderId: string) => {
  const queryClient = useQueryClient()
  const checkout = useQuery(checkoutQuery(orderId))
  const settle = (change: Partial<Checkout>) => {
    queryClient.setQueryData(checkoutQuery(orderId).queryKey, (current) => current && { ...current, ...change })
  }
  return { checkout, settle }
}

// The quote for the chosen add-ons, asked 200 ms after the last change; meanwhile the last answer stays (the total
// glides from it). `request` is the current choice, the one a confirmation must price.
export const useCheckoutPrice = (order: HeldOrderDto, addOns: OrderAddOns) => {
  const request = orderPriceRequest(order, addOns)
  const choice = JSON.stringify(addOns)
  const settled = useDebouncedValue(choice, PRICE_DEBOUNCE_MS)
  const query = useQuery({
    ...priceQuery(orderPriceRequest(order, JSON.parse(settled) as OrderAddOns)),
    placeholderData: keepPreviousData,
  })
  return { query, request }
}

const GONE: ReadonlySet<ErrorCode> = new Set(['ADD_ON_NOT_OFFERED', 'CATALOGUE_ITEM_ARCHIVED', 'NOT_FOUND'])

// G17: which chosen add-ons stopped being offered since the hold. The api names none of them, so each is priced on
// its own (on its court); one the api refuses as not offered, archived or unknown is gone.
export const goneAddOns = async (queryClient: QueryClient, order: HeldOrderDto, addOns: OrderAddOns) => {
  const chosen = order.bookings.flatMap(({ id, resource }) =>
    (addOns[id] ?? []).map((addOn) => ({ bookingId: id, resourceId: resource.id, addOn })),
  )
  const refused = await Promise.all(
    chosen.map(({ resourceId, addOn }) =>
      queryClient
        .query(
          priceQuery({
            activityId: order.activity.id,
            startsAt: order.startsAt,
            minutes: order.minutes,
            courts: [{ resourceId, addOns: [addOn] }],
          }),
        )
        .then(
          () => false,
          (error: unknown) => {
            const code = apiErrorCode(error)
            return code !== null && GONE.has(code)
          },
        ),
    ),
  )
  return chosen.filter((_, index) => refused[index]).map(({ bookingId, addOn }) => ({ bookingId, ...addOn }))
}
