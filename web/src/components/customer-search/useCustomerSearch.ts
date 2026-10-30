import { keepPreviousData } from '@tanstack/react-query'

import { useCustomerSearchFind } from 'src/api/endpoints/customer-desk/customer-desk'
import { customerSearchFindBodyQMax, customerSearchFindBodyQMin } from 'src/api/zod/customer-desk/customer-desk.zod'
import { useDebouncedValue } from 'src/common/useDebouncedValue'

import type { CustomerHitDto } from 'src/api/model'

const SEARCH_DEBOUNCE_MS = 150

export type PickedCustomer = Pick<CustomerHitDto, 'id' | 'firstName' | 'lastName'>

export const searchQueryOf = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, customerSearchFindBodyQMax)

export const isSearchable = (query: string) => query.length >= customerSearchFindBodyQMin

// The ranked hits for the typed text, once it settles; later keystrokes keep the previous hits on screen.
export const useCustomerSearch = (text: string) => {
  const query = useDebouncedValue(searchQueryOf(text), SEARCH_DEBOUNCE_MS)
  const enabled = isSearchable(query)
  const search = useCustomerSearchFind(
    { q: query },
    { query: { enabled, placeholderData: keepPreviousData, refetchOnWindowFocus: false, retry: false } },
  )
  return { query, enabled, search, settling: query !== searchQueryOf(text) }
}
