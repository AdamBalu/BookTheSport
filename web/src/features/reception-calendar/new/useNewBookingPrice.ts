import { keepPreviousData } from '@tanstack/react-query'

import { useQuotesDeskQuote } from 'src/api/endpoints/quotes/quotes'
import { useDeskBookingsPayLater } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { DeskQuoteRequestDto } from 'src/api/model'

// §11: the desk price follows the dialog's choices 200 ms after they settle.
const QUOTE_DEBOUNCE_MS = 200
// The app's default for a read: a priced answer keeps it.
const PRICED_FRESH_MS = 30_000

type PriceQuery = {
  activityId: string
  date: string
  // null for a walk-in or while nobody is chosen.
  customerProfileId: string | null
  chosen: boolean
  request: DeskQuoteRequestDto | null
}

// The desk price of the current choice (POST /pricing/desk-quotes) and whether pay later is allowed for whom it is
// (BKG-5; a walk-in has only the activity's own rule).
export const useNewBookingPrice = ({ activityId, date, customerProfileId, chosen, request }: PriceQuery) => {
  const payLater = useDeskBookingsPayLater(
    { activityId, date, ...(customerProfileId !== null && { customerProfileId }) },
    { query: { enabled: chosen, placeholderData: keepPreviousData } },
  )
  const body = request === null ? null : JSON.stringify(request)
  const settled = useDebouncedValue(body, QUOTE_DEBOUNCE_MS)
  const price = useQuotesDeskQuote(
    settled === null ? ({} as DeskQuoteRequestDto) : (JSON.parse(settled) as DeskQuoteRequestDto),
    {
      query: {
        enabled: settled !== null,
        placeholderData: keepPreviousData,
        retry: false,
        // A time without a price is asked again when it is picked again: the centre may have priced it meanwhile.
        staleTime: ({ state }) => (state.data?.priced === false ? 0 : PRICED_FRESH_MS),
      },
    },
  )
  const quote = price.data?.priced ? price.data : undefined
  return {
    payLater: chosen ? (payLater.data ?? null) : null,
    quote,
    // The answer for this choice, not a kept one: the time has no price (G-R16).
    unpriced: price.data?.priced === false && !price.isPlaceholderData,
    error: price.error,
    // The shown price belongs to the current choice, so its fingerprint is the one the create compares (ADR-0043).
    current:
      quote !== undefined &&
      body !== null &&
      body === settled &&
      !price.isPlaceholderData &&
      !price.isFetching &&
      !price.isError,
  }
}
