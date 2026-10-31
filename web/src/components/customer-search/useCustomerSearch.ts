import { keepPreviousData } from '@tanstack/react-query'

import { useCustomerSearchFind } from 'src/api/endpoints/customer-desk/customer-desk'
import { customerSearchFindBodyQMax, customerSearchFindBodyQMin } from 'src/api/zod/customer-desk/customer-desk.zod'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { CustomerHitDto } from 'src/api/model'

const SEARCH_DEBOUNCE_MS = 150

// Who a pick hands back: enough to show the person (contact, groups) and the warnings a booking dialog draws.
export type PickedCustomer = Pick<
  CustomerHitDto,
  'id' | 'firstName' | 'lastName' | 'phoneE164' | 'groups' | 'owedMinor' | 'standing'
>

export const searchQueryOf = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, customerSearchFindBodyQMax)

export const isSearchable = (query: string) => query.length >= customerSearchFindBodyQMin

// The ranked hits for the typed text, once it settles; later keystrokes keep the previous hits on screen. `answered`
// says the data belongs to the text as typed right now, so only then may a key act on the rows. `limit` caps the hits
// (the api's default otherwise).
export const useCustomerSearch = (text: string, limit?: number) => {
  const query = useDebouncedValue(searchQueryOf(text), SEARCH_DEBOUNCE_MS)
  const enabled = isSearchable(query)
  const search = useCustomerSearchFind(
    { q: query, ...(limit !== undefined && { limit }) },
    { query: { enabled, placeholderData: keepPreviousData, refetchOnWindowFocus: false, retry: false } },
  )
  const settling = query !== searchQueryOf(text)
  const answered = !settling && !search.isPlaceholderData && !search.isFetching
  return { query, enabled, search, settling, answered }
}
