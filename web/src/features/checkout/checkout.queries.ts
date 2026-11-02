import { keepPreviousData, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  bookingAvailabilityGetPrice,
  getBookingAvailabilityGetPriceMutationKey,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { bookingsGetOrder, bookingsHold, getBookingsHoldMutationKey } from 'src/api/endpoints/bookings/bookings'
import { useCentre } from 'src/centre/useCentre'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { apiErrorCode, PriceUnavailableError } from 'src/utils/apiError'
import { mustPrepay } from 'src/utils/mustPrepay'

import type { StartSelection } from './checkout.selection'
import type { TenderChoice } from './useCheckoutTenders'
import type { QueryClient } from '@tanstack/react-query'
import type {
  BenefitCardsReqDto,
  BookingAddOnReqDto,
  BookingCheckoutDto,
  BookingPriceDto,
  BookingPriceRequestDto,
  ErrorCode,
  HeldOrderDto,
  RemainderMethod,
} from 'src/api/model'

const PRICE_DEBOUNCE_MS = 200
const PENDING_URL_POLL_MS = 2000

// The chosen add-ons of each booking of the order (bookingId → its add-ons, in one order).
export type OrderAddOns = Record<string, BookingAddOnReqDto[]>

// `deadline` 0: released or ran out; `confirmedAt`: when this page got the order's confirmation; `paying`: the page is on
// its way to the gateway, which is not leaving the checkout (payments design §10).
export type Checkout = { order: HeldOrderDto; deadline: number; confirmedAt: string | null; paying: boolean }

// What credit draws of this quote with the tile as it stands: the server's figure, never a `min` of ours (credit §4).
export const creditDrawOf = (checkout: BookingCheckoutDto | null | undefined, creditOn: boolean) =>
  creditOn ? (checkout?.credit?.drawMinor ?? 0) : 0

// The ways to settle what is left, with the tile on or off (G-KC3): the quote answers both, and the client works out
// neither. `credit` among them means the draw covers everything.
export const payableMethods = (checkout: BookingCheckoutDto | null | undefined, creditOn = false): RemainderMethod[] =>
  creditDrawOf(checkout, creditOn) > 0
    ? (checkout?.remainderMethods ?? [])
    : (checkout?.credit?.remainderMethodsWithoutCredit ?? checkout?.remainderMethods ?? [])

// The price check is a read over the POST route; one request is one quote, so its answer is kept until the
// confirmation says otherwise (PRICE_CHANGED invalidates it). Checkout cannot go on without a price, so a time that has
// none reads here as the refusal the hold or the confirmation would answer.
export const priceQuery = (request: BookingPriceRequestDto) =>
  queryOptions({
    queryKey: [...getBookingAvailabilityGetPriceMutationKey(), request],
    queryFn: async ({ signal }): Promise<BookingPriceDto> => {
      const answer = await bookingAvailabilityGetPrice(request, signal)
      if (!answer.priced) throw new PriceUnavailableError(answer)
      return answer
    },
    staleTime: Infinity,
  })

// What cards may have changed is every count's answer, so all the quotes go.
export const invalidatePrices = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: getBookingAvailabilityGetPriceMutationKey() })

const NO_TENDERS: TenderChoice = { passId: null, discountCode: null, voucherCode: null }

// The order's quote request in `courts` form (§18.3), the courts in the order's display order, with the chosen cards,
// the pass and the codes.
const orderPriceRequest = (
  order: HeldOrderDto,
  addOns: OrderAddOns,
  cards: BenefitCardsReqDto | null = null,
  { passId, discountCode, voucherCode }: TenderChoice = NO_TENDERS,
): BookingPriceRequestDto => ({
  activityId: order.activity.id,
  startsAt: order.startsAt,
  minutes: order.minutes,
  courts: order.bookings.map(({ id, resource, startsAt, minutes }) => ({
    resourceId: resource.id,
    startsAt,
    minutes,
    addOns: addOns[id] ?? [],
  })),
  ...(cards && { benefitCards: cards }),
  ...(passId !== null && { passId }),
  ...(discountCode !== null && { discountCode }),
  ...(voucherCode !== null && { voucherCode }),
})

// The deadline is on this device's clock, from the api's own `serverNow`, so a skewed clock does not matter.
const checkoutOf = (order: HeldOrderDto): Checkout => ({
  order,
  deadline: Date.now() + Date.parse(order.holdExpiresAt) - Date.parse(order.serverNow),
  confirmedAt: null,
  paying: false,
})

// The order checkout shows: read once per page (`GET /bookings/orders/:orderId` on a reload), never refetched by the
// cache, so the countdown keeps its deadline; the hold seeds it.
export const checkoutQuery = (orderId: string) =>
  queryOptions({
    queryKey: ['checkout', orderId],
    queryFn: async ({ signal }) => checkoutOf(await bookingsGetOrder(orderId, signal)),
    staleTime: Infinity,
    retry: false,
    // A live payment has no address only in the moment before the gateway answered; then the page asks again.
    refetchInterval: ({ state }) =>
      state.data?.order.pendingPayment?.redirectUrl === null ? PENDING_URL_POLL_MS : false,
  })

// The hold of a selection: one per visit of the entry (a history entry), never retried or refetched, each run a new
// hold. There is no event to fire a mutation from, and an effect would hold twice.
const holdQuery = (selection: StartSelection, visit: string, queryClient: QueryClient) =>
  queryOptions({
    queryKey: [...getBookingsHoldMutationKey(), selection, visit],
    queryFn: async () => {
      const order = await bookingsHold(selection)
      queryClient.setQueryData(checkoutQuery(order.orderId).queryKey, checkoutOf(order))
      queryClient.setQueryData(priceQuery(orderPriceRequest(order, {})).queryKey, order.price)
      invalidateAvailability(queryClient)
      return order.orderId
    },
    staleTime: Infinity,
    retry: false,
  })

// Checkout's entry (G12): the price check first, so a customer who must prepay is told so before any hold is made.
export const useCheckoutStart = (selection: StartSelection, visit: string) => {
  const queryClient = useQueryClient()
  const { voucherCodes } = useCentre().offers
  const check = useQuery(
    priceQuery({
      activityId: selection.activityId,
      startsAt: selection.startsAt,
      minutes: selection.minutes,
      courts: selection.resourceIds.map((resourceId) => ({ resourceId, addOns: [] })),
    }),
  )
  const prepay = mustPrepay(check.data?.checkout, voucherCodes)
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

// The quote for the chosen add-ons, cards, pass and codes, asked 200 ms after the last change; meanwhile the last answer
// stays (the total glides from it). `request` is the current choice, the one a confirmation must price; `current` says
// the query is on that choice and `answered` that its answer is in, not an older one kept on screen or a refusal.
export const useCheckoutPrice = (
  order: HeldOrderDto,
  addOns: OrderAddOns,
  cards: BenefitCardsReqDto | null,
  tenders: TenderChoice,
) => {
  const request = orderPriceRequest(order, addOns, cards, tenders)
  const choice = JSON.stringify({ addOns, cards, tenders })
  const settled = useDebouncedValue(choice, PRICE_DEBOUNCE_MS)
  const asked = JSON.parse(settled) as { addOns: OrderAddOns; cards: BenefitCardsReqDto | null; tenders: TenderChoice }
  const query = useQuery({
    ...priceQuery(orderPriceRequest(order, asked.addOns, asked.cards, asked.tenders)),
    placeholderData: keepPreviousData,
  })
  const current = choice === settled
  return {
    query,
    request,
    current,
    answered: current && !query.isFetching && !query.isPlaceholderData && !query.isError,
  }
}

const GONE: ReadonlySet<ErrorCode> = new Set(['ADD_ON_NOT_OFFERED', 'CATALOGUE_ITEM_ARCHIVED', 'NOT_FOUND'])

// A quote refused over a chosen add-on: the press is what finds which one and takes it off (G17).
export const addOnRefused = (error: unknown) => {
  const code = apiErrorCode(error)
  return code !== null && GONE.has(code)
}

// G17: which chosen add-ons stopped being offered since the hold. The api names none of them, so each is priced on
// its own (on its court); one the api refuses as not offered, archived or unknown is gone.
export const goneAddOns = async (queryClient: QueryClient, order: HeldOrderDto, addOns: OrderAddOns) => {
  const chosen = order.bookings.flatMap(({ id, resource, startsAt, minutes }) =>
    (addOns[id] ?? []).map((addOn) => ({ bookingId: id, resourceId: resource.id, startsAt, minutes, addOn })),
  )
  const refused = await Promise.all(
    chosen.map(({ resourceId, startsAt, minutes, addOn }) =>
      queryClient
        .query(
          priceQuery({
            activityId: order.activity.id,
            startsAt,
            minutes,
            courts: [{ resourceId, startsAt, minutes, addOns: [addOn] }],
          }),
        )
        .then(() => false, addOnRefused),
    ),
  )
  return chosen.filter((_, index) => refused[index]).map(({ bookingId, addOn }) => ({ bookingId, ...addOn }))
}
